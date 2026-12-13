import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { createSupplyBackend } from "../src/server/backend.ts"
import { supplyCookies } from "../src/server/network.ts"
import { startSupply } from "../server.mjs"
import { filterCatalog, FilterError } from "../src/domain/filter.ts"

let server
before(async () => {
  server = await startSupply({ port: 0, production: process.env.SUPPLY_PRODUCTION === "1" })
})
after(async () => {
  await server?.close()
})

function api(path, { cookie = "", method = "GET", body, signal } = {}) {
  return fetch(server.origin + "/api/" + path, {
    method,
    signal,
    headers: { cookie, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}
const cookies = (response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ")

test("facet URLs, product data, empty matches and validation use the HTTP contract", async () => {
  const catalog = await (await api("catalog")).json()
  assert.ok(catalog.products.length >= 10)
  assert.ok(catalog.products.every((item) => !("variants" in item) && !("details" in item)))
  const filtered = await (await api("catalog?category=objects&collection=stickers&max=4&q=decal")).json()
  assert.equal(filtered.products.length, 2)
  assert.ok(filtered.products.every((item) => item.category === "objects" && item.collection === "stickers"))
  for (const query of ["q=field", "min=150&max=150", "min=151&max=175", "category=apparel&max=32"]) {
    const fresh = await (await api("catalog?" + query)).json()
    assert.deepEqual(filterCatalog(catalog, new URLSearchParams(query)), fresh)
  }
  assert.deepEqual(
    filterCatalog(catalog, new URLSearchParams("min=150&max=150")).products.map((p) => p.slug),
    ["digital-gift-card"],
  )
  assert.throws(() => filterCatalog(catalog, new URLSearchParams("min=NaN")), FilterError)
  assert.deepEqual((await (await api("catalog?min=500")).json()).products, [])
  assert.equal((await api("catalog?collection=missing")).status, 404)
  assert.equal((await api("catalog?min=NaN")).status, 400)
  assert.equal((await api("products/missing")).status, 404)
  const radio = await (await api("products/relay-radio")).json()
  assert.equal(radio.variants[0].stock, 9)
})

test("only successful catalog reads without filters can be retained for a warm projection", async () => {
  for (const path of ["catalog", "catalog?network=real"]) {
    const response = await api(path)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("cache-control"), "private, max-age=30")
    assert.equal(response.headers.get("vary"), "Cookie")
    assert.equal(cookies(response), "")
  }
  for (const [path, status] of [
    ["catalog?collection=field-kit", 200],
    ["catalog?q=radio", 200],
    ["products/relay-radio", 200],
    ["cart", 200],
    ["network", 200],
    ["catalog?collection=missing", 404],
    ["catalog?network=offline", 503],
    ["catalog?min=NaN", 400],
  ]) {
    const response = await api(path)
    assert.equal(response.status, status, path)
    assert.equal(response.headers.get("cache-control"), "private, no-store", path)
  }
})

test("the external catalog supports credential-free reads, resource timing and optional network profiles", async () => {
  const service = createSupplyBackend({ defaultProfile: "real" })
  const crossOrigin = (path, init) =>
    service(
      new Request("https://api.example.test/api/" + path, {
        headers: { Origin: "https://shop.example.test" },
        ...init,
      }),
    )
  const catalog = await crossOrigin("catalog?collection=stickers")
  assert.equal(catalog.headers.get("server-timing"), "simulated;dur=0")
  assert.equal(catalog.headers.get("access-control-allow-origin"), "*")
  assert.equal(catalog.headers.get("timing-allow-origin"), "*")
  assert.equal(catalog.headers.get("access-control-allow-credentials"), null)
  assert.equal(catalog.headers.get("set-cookie"), null)
  assert.ok((await catalog.json()).products.every((row) => row.collection === "stickers"))

  const offline = await crossOrigin("products/relay-radio?network=offline")
  assert.equal(offline.status, 503)
  assert.equal(offline.headers.get("access-control-allow-origin"), "*")
  const restored = await crossOrigin("products/relay-radio?network=real", { headers: { Cookie: "sy_network=offline" } })
  assert.equal(restored.status, 200)
  assert.equal(restored.headers.get("server-timing"), "simulated;dur=0")
  const invalid = await crossOrigin("catalog?network=unrecognized")
  assert.equal(invalid.status, 400)
  for (const path of ["cart", "network", "newsletter"]) {
    const response = await crossOrigin(path)
    assert.equal(response.headers.get("access-control-allow-origin"), null)
    assert.equal((await crossOrigin(path, { method: "POST", body: "{}" })).status, 403)
  }
  assert.equal(
    supplyCookies("analytics=10; sy_network=slow; sy_test=ignored; sy_bag=id; sy_images=1"),
    "sy_bag=id; sy_network=slow; sy_images=1",
  )
})

test("newsletter validates the email and returns a simulated acknowledgement", async () => {
  const subscribe = (email) => api("newsletter", { method: "POST", body: { email } })
  assert.equal((await subscribe("bad address")).status, 400)
  assert.deepEqual(await (await subscribe("demo@example.test")).json(), { subscribed: true })
})

test("isolated bags validate inventory and merge concurrent additions atomically", async () => {
  const alice = cookies(await api("cart"))
  const bob = cookies(await api("cart"))
  assert.notEqual(alice, bob)
  const update = (quantity, options = {}) =>
    api("cart", {
      cookie: alice,
      method: "POST",
      body: { slug: "relay-radio", variantId: "signal-orange", quantity },
      ...options,
    })
  const writes = await Promise.all([update(5), update(5)])
  assert.deepEqual(writes.map((r) => r.status).sort(), [200, 409])
  assert.equal((await (await api("cart", { cookie: alice })).json()).total, 340)
  assert.equal((await (await api("cart", { cookie: bob })).json()).quantity, 0)
  assert.equal((await update(1.5)).status, 400)
  assert.equal((await update(-1)).status, 400)
  assert.equal((await update(0)).status, 400)
  assert.equal(
    (
      await api("cart", {
        cookie: alice,
        method: "POST",
        body: { slug: "survey-compass", variantId: "brass", quantity: 1 },
      })
    ).status,
    409,
  )
  assert.equal((await (await update(2, { method: "PATCH" })).json()).quantity, 2)
  assert.deepEqual(await (await update(0, { method: "PATCH" })).json(), { lines: [], quantity: 0, total: 0 })
})

test("gift cards price each denomination and preserve separate recipients under the session", async () => {
  const buyer = cookies(await api("cart"))
  const item = { slug: "digital-gift-card", variantId: "150", quantity: 1 }
  const recipient = { recipientName: "Luz", recipientEmail: "luz@example.test", giftMessage: "For your desk." }
  const write = (body, method = "POST", cookie = buyer) => api("cart", { method, cookie, body: { ...item, ...body } })
  assert.equal((await write({})).status, 400)
  assert.equal((await write({ ...recipient, giftMessage: "x".repeat(201) })).status, 400)
  assert.equal((await write({ ...recipient, sendOn: "2099-02-31" })).status, 400)
  const today = new Date().toISOString().slice(0, 10)
  const later = new Date(Date.now() + 91 * 86400000).toISOString().slice(0, 10)
  assert.equal((await write({ ...recipient, sendOn: later })).status, 400)
  const first = await (await write({ ...recipient, sendOn: today })).json()
  assert.equal(first.total, 150)
  assert.equal(first.lines[0].unitPrice, 150)
  assert.equal(first.lines[0].recipient.sendOn, today)
  const second = await (await write({ ...recipient, recipientName: "Paz" })).json()
  assert.equal(second.total, 300)
  assert.equal(second.lines.length, 2)
  const lineId = second.lines[1].lineId
  assert.notEqual(lineId, second.lines[0].lineId)
  assert.equal((await write({ quantity: 2 }, "PATCH")).status, 404)
  assert.equal((await write({ lineId, quantity: 2 }, "PATCH", cookies(await api("cart")))).status, 404)
  const changed = await (await write({ lineId, quantity: 2 }, "PATCH")).json()
  assert.equal(changed.total, 450)
  assert.equal(changed.lines[1].recipient.name, "Paz")
  const afterRemoval = await (await write({ lineId, quantity: 0 }, "PATCH")).json()
  assert.equal(afterRemoval.lines.length, 1)
  assert.equal(afterRemoval.total, 150)
})

test("network profiles affect real time to first response, bandwidth, failure and aborted writes", async () => {
  const cookie = cookies(await api("cart"))
  const select = async (profile) => {
    const response = await api("network", { cookie, method: "POST", body: { profile } })
    assert.equal(response.status, 200)
    return [cookie, cookies(response)].join("; ")
  }
  const slow = await select("slow")
  const start = performance.now()
  const read = await api("products/relay-radio", { cookie: slow })
  assert.ok(performance.now() - start >= 1100)
  assert.equal(read.headers.get("server-timing"), "simulated;dur=1200")
  const kill = AbortSignal.timeout(150)
  await assert.rejects(
    api("cart", {
      cookie: slow,
      method: "POST",
      signal: kill,
      body: { slug: "relay-radio", variantId: "signal-orange", quantity: 1 },
    }),
    (error) => error.name === "TimeoutError",
  )

  const offline = await select("offline")
  assert.equal((await api("catalog", { cookie: offline })).status, 503)
  assert.equal((await api("network", { cookie: offline })).status, 200)
  const throttled = await select("throttled")
  const response = await api("catalog", { cookie: throttled })
  const beforeBody = performance.now()
  const payload = await response.text()
  // The first chunk has already been transmitted when fetch exposes the headers.
  const remainingBytes = Buffer.byteLength(payload) - 512
  assert.ok(performance.now() - beforeBody >= (remainingBytes / 4096) * 800)
  assert.equal((await (await api("cart", { cookie: slow })).json()).quantity, 0)
})

test("the optional image profile delays, fails and paces original WebP files per browser", async () => {
  const jar = new Map()
  const cookie = () => Array.from(jar, ([name, value]) => name + "=" + value).join("; ")
  const set = async (body) => {
    const response = await api("network", { method: "POST", cookie: cookie(), body })
    assert.equal(response.status, 200)
    for (const entry of response.headers.getSetCookie()) {
      const [name, value] = entry.split(";")[0].split("=")
      jar.set(name, value)
    }
    return response.json()
  }
  const art = (signal) => fetch(server.origin + "/art/relay-radio.webp", { headers: { cookie: cookie() }, signal })
  assert.equal((await set({ profile: "offline" })).images, false)
  const original = await art()
  assert.equal(original.status, 200)
  assert.equal(original.headers.get("content-type"), "image/webp")
  const bytes = Buffer.from(await original.arrayBuffer())
  assert.equal(bytes.subarray(8, 12).toString(), "WEBP")
  const enabled = await set({ images: true })
  assert.equal(enabled.profile, "offline")
  assert.equal((await art()).status, 503)
  const freshSession = await fetch(server.origin + "/art/relay-radio.webp")
  assert.equal(freshSession.status, 200)
  await freshSession.body.cancel()

  assert.equal((await set({ profile: "slow" })).images, true)
  const before = performance.now()
  const slow = await art()
  assert.ok(performance.now() - before >= 1100)
  assert.equal(slow.headers.get("server-timing"), "simulated;dur=1200")
  assert.deepEqual(Buffer.from(await slow.arrayBuffer()), bytes)

  // Read just a portion of this large image to exercise cancellation mid-transfer.
  await set({ profile: "throttled" })
  const abort = new AbortController()
  const limited = await art(abort.signal)
  assert.equal(limited.headers.get("content-length"), String(bytes.length))
  const reader = limited.body.getReader()
  const start = performance.now()
  let received = 0
  while (received < 2048) received += (await reader.read()).value.length
  assert.ok(performance.now() - start >= 250)
  abort.abort()
  await assert.rejects(reader.read(), (error) => error.name === "AbortError")
  assert.equal((await set({ images: false })).profile, "throttled")
  assert.equal((await (await api("network", { cookie: cookie() })).json()).images, false)
  const unpaced = await art()
  assert.equal(unpaced.headers.get("server-timing"), null)
  assert.deepEqual(Buffer.from(await unpaced.arrayBuffer()), bytes)
})
