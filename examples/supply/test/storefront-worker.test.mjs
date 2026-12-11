import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, test } from "node:test"
import { createServer } from "vite-plus"
import { fileURLToPath } from "node:url"
import { createSupplyBackend } from "../src/server/backend.ts"

const store = "https://shop.example.test"
const api = "https://inventory.example.test"
const template = await readFile(new URL("../index.html", import.meta.url), "utf8")
const paths = []
const assets = {
  async fetch(request) {
    const path = new URL(request.url).pathname
    paths.push(path)
    if (path === "/index.html") return new Response(template)
    if (path === "/art/relay-radio.webp")
      return new Response(new Uint8Array([1, 2]), { headers: { "content-type": "image/webp" } })
    return new Response(null, { status: 404 })
  },
}

let vite, worker
before(async () => {
  vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
  })
  worker = (await vite.ssrLoadModule("/cloud/storefront/worker.ts")).default
})
after(async () => {
  await vite?.close()
})
const request = (path, options) => worker.fetch(new Request(store + path, options), { API_ORIGIN: api, ASSETS: assets })

function inventory(t) {
  const serve = createSupplyBackend({ defaultProfile: "real" })
  const requests = []
  t.mock.method(globalThis, "fetch", (input, options) => {
    const outgoing = new Request(input, options)
    requests.push(outgoing)
    assert.equal(new URL(outgoing.url).origin, api)
    return serve(outgoing)
  })
  return requests
}

test("a cold PDP renders from the API and establishes its first-party session before private reads", async (t) => {
  const reads = inventory(t)
  const response = await request("/products/relay-radio", { headers: { cookie: "other_app=private" } })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "private, no-store")
  const cookie = response.headers.getSetCookie()[0]
  assert.match(cookie, /^sy_bag=/)
  assert.match(cookie, /; Secure/)
  const html = await response.text()
  assert.match(html, /<h1[^>]*>Relay Radio<\/h1>/)
  assert.ok(html.includes('name="supply-api-origin" content="' + api + '"'))
  const paired = cookie.split(";")[0]
  assert.ok(!html.includes(paired.split("=")[1]))
  // One detail read for the document, before any other request of this test: the
  // browser takes the same answer from the payload instead of reading it again.
  assert.deepEqual(
    reads.filter((r) => new URL(r.url).pathname.startsWith("/api/products/")).map((r) => new URL(r.url).pathname),
    ["/api/products/relay-radio"],
  )
  assert.match(html, /"initialData":\[\{"key":/)
  assert.equal(reads.find((r) => new URL(r.url).pathname === "/api/cart")?.headers.get("cookie"), paired)
  assert.ok(reads.every((r) => !r.headers.get("cookie")?.includes("other_app")))
  const head = await request("/products/relay-radio", { method: "HEAD", headers: { cookie: paired } })
  assert.equal(head.status, 200)
  assert.equal(head.body, null)
  assert.equal(head.headers.has("set-cookie"), false)
  const redirect = await request("/products/digital-gift-card")
  assert.equal(redirect.status, 302)
  assert.equal(new URL(redirect.headers.get("location"), store).searchParams.get("Value"), "$15")
})

test("network controls preserve multiple cookies and native cart submissions update the same session", async (t) => {
  const calls = inventory(t)
  const changed = await request("/api/network", {
    method: "POST",
    headers: { "content-type": "application/json", origin: store },
    body: JSON.stringify({ profile: "real", images: true }),
  })
  assert.equal(changed.status, 200)
  const cookies = changed.headers.getSetCookie()
  assert.deepEqual(cookies.map((value) => value.split("=")[0]).sort(), ["sy_bag", "sy_images", "sy_network"])
  assert.ok(cookies.every((value) => value.includes("; Secure")))
  const session = cookies.map((value) => value.split(";")[0]).join("; ")
  const form = new URLSearchParams({ slug: "relay-radio", variantId: "signal-orange", quantity: "1", intent: "add" })
  const action = (origin) =>
    request("/products/relay-radio", {
      method: "POST",
      headers: { origin, cookie: "other_app=private; " + session },
      body: form,
    })
  const forbidden = await action("https://another-store.example.test")
  assert.equal(forbidden.status, 403)
  assert.equal(calls.length, 1)
  const cart = await action(store)
  assert.equal(cart.status, 303)
  assert.equal(cart.headers.get("location"), "/cart")
  assert.ok(!calls.at(-1).headers.get("cookie").includes("other_app"))
  const check = await request("/api/cart", { headers: { cookie: session } })
  assert.equal((await check.json()).quantity, 1)
})

test("only the renderer sees the HTML template and the image network lab also applies to HEAD", async () => {
  paths.length = 0
  for (const path of ["/index.html", "/supply/index.html", "/supply/", "/art/missing.png", "/assets/missing.js"]) {
    assert.equal((await request(path)).status, 404)
  }
  assert.deepEqual(paths, ["/assets/missing.js"])
  const offline = await request("/art/relay-radio.webp", {
    method: "HEAD",
    headers: { cookie: "sy_images=1; sy_network=offline" },
  })
  assert.equal(offline.status, 503)
  assert.equal(offline.body, null)
  const real = await request("/art/relay-radio.webp")
  assert.deepEqual(new Uint8Array(await real.arrayBuffer()), new Uint8Array([1, 2]))
  assert.match(real.headers.get("cache-control"), /no-store/)
})
