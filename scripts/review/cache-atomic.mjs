// Exercise the built public package with separate IndexedDB connections.
// Only the attempted commit in the first tab waits at the barrier.
import assert from "node:assert/strict"
import { chromium, webkit } from "playwright"
import { createServer } from "vite"

const client = `
import { Effect, HashMap, Layer, Option, Schema, SchemaGetter } from "effect"
import * as Cache from "@adeptus/core/cache"
import { Store } from "@adeptus/core/advanced"

const options = { schema: Schema.String, lifetime: { freshFor: 60000, usableFor: 120000 } }
export const run = ({ name, operation, delayed, conditional }) => Effect.runPromise(
  Effect.gen(function* () {
    const db = yield* Cache.AtomicStorage
    const storage = Layer.succeed(Cache.AtomicStorage, {
      ...db,
      commit: (batch) => delayed && HashMap.size(batch.writes)
        ? Effect.andThen(Effect.promise(() => window.waitForWinner()), db.commit(batch))
        : db.commit(batch),
    })
    const ports = yield* Layer.build(Store.ports(Cache.atomic(storage)))
    const cache = yield* Effect.provide(Store.fromPorts, ports)
    if (operation === "family") {
      const family = "products:2026"
      const member = 'query:products:2026:{"id":1}'
      const inputs = ["price", "inventory"]
      for (const key of inputs) yield* cache.adopt(key, "v1", options)
      yield* cache.adopt(member, "derived", { ...options, builtFrom: inputs })
      const reserve = () => cache.reserve("catalog-page", { queries: [family] })
      const pending = yield* reserve()
      const before = yield* cache.version(member)
      yield* Effect.promise(() => window.expirePrice())
      const retired = yield* cache.version(member)
      const stale = yield* pending.adopt("stale", options)
      const fresh = yield* (yield* reserve()).adopt("fresh", options)
      yield* cache.expire(["inventory"])
      const cycle = yield* (yield* cache.reserve(member, { queries: [family] })).adopt("cycle", options)
      return { changed: before !== retired, stable: retired === (yield* cache.version(member)), stale, fresh, cycle }
    }
    if (operation === "seed") {
      yield* cache.adopt("origin", "v1", options)
      return yield* cache.adopt('query:items:{"id":1}', "derived", {
        ...options, builtFrom: ["origin"], tags: ["member-tag"]
      })
    }
    if (operation === "encode") {
      const pending = yield* cache.reserve(name, { tags: ["catalog"], queries: ["items"] })
      const schema = Schema.String.pipe(Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform(value => value),
        encode: SchemaGetter.transformEffect(value =>
          Effect.as(Effect.promise(() => window.expireDuringEncoding()), value)),
      }))
      return yield* pending.adopt("shipped", { ...options, schema })
    }
    if (operation === "expire") {
      const marker = Store.DataKey.make("atomic-v3:0::expiries")
      const previous = yield* db.read(marker)
      const result = yield* cache.mutations.expire([name])
      return Option.isSome(result) && (yield* db.read(marker)) === Cache.nextMarker(previous)
    }
    if (operation === "version") return yield* cache.version(name)
    if (operation === "read") {
      const result = yield* cache.read(Store.DataKey.make(name), {
        schema: Schema.String, staleMillis: 60000, force: false, load: Effect.succeed("miss")
      })
      return result.data
    }
    if (operation === "revoke") return yield* (yield* cache.reserve(name)).revoke()
    if (conditional) return (yield* (yield* cache.reserve(name)).adopt(delayed ? "A" : "B", options)) === "Stored"
    return yield* cache.adopt(name, delayed ? "A" : "B", options)
  }).pipe(Effect.provide(Cache.indexedDB("adeptus-review")), Effect.scoped)
)
// Keep the first Store alive while the second tab changes an input. With
// Web Storage, stop the real events before the adapter gets them, then
// replay them after the read. IndexedDB has no notification dependency.
export const projection = async (kind, writer) => {
  const events = []
  let observed
  const notified = new Promise(resolve => { observed = resolve })
  const hold = event => {
    event.stopImmediatePropagation()
    events.push(event)
    observed()
  }
  const delay = !writer && kind === "web"
  if (delay) window.addEventListener("storage", hold, true)
  const layer = kind === "web" ? Cache.localStorage : Cache.atomic(Cache.indexedDB("adeptus-review"))
  const body = Effect.gen(function* () {
    const store = yield* Store.fromPorts
    const input = "input-" + kind
    const summary = Store.DataKey.make("summary-" + kind)
    if (writer) return yield* store.adopt(input, "new", options)
    yield* store.adopt(input, "old", options)
    yield* store.adopt(summary, "old summary", { ...options, builtFrom: [input] })
    yield* Effect.promise(() => window.replaceInput())
    if (delay) yield* Effect.promise(() => Promise.race([
      notified,
      new Promise((_, reject) => setTimeout(() => reject(new Error("Missing storage event")), 5000))
    ]))
    const read = { schema: Schema.String, staleMillis: 60000, force: false, load: Effect.succeed("rebuilt") }
    const before = (yield* store.read(summary, read)).data
    if (delay) {
      window.removeEventListener("storage", hold, true)
      for (const event of events) window.dispatchEvent(event)
    }
    const after = (yield* store.read(summary, { ...read, load: Effect.succeed("unnecessary") })).data
    return { before, after, delayed: events.length > 0 }
  })
  try {
    return await Effect.runPromise(body.pipe(Effect.provide(Store.ports(layer))))
  } finally {
    if (delay) window.removeEventListener("storage", hold, true)
  }
}

`

const server = await createServer({
  cacheDir: "node_modules/.vite-review-atomic",
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0 },
  plugins: [
    {
      name: "review-cache-atomic",
      resolveId(id) {
        if (id === "/atomic-client.js") return "\0atomic-client"
      },
      load(id) {
        if (id === "\0atomic-client") return client
      },
      configureServer(server) {
        server.middlewares.use("/atomic-test", (_req, res) => {
          res.setHeader("Content-Type", "text/html")
          res.end("<!doctype html><title>Atomic storage contract</title>")
        })
      },
    },
  ],
})

const check = async (engine) => {
  const browser = await engine.launch()
  try {
    const context = await browser.newContext()
    for (const [delayed, winner, conditional] of [
      ["adopt", "adopt", true],
      ["revoke", "adopt", true],
      ["adopt", "adopt", false],
      ["adopt", "revoke", false],
    ]) {
      const name = delayed + "-" + winner + "-" + conditional
      const [a, b] = await Promise.all([context.newPage(), context.newPage()])
      const paused = Promise.withResolvers()
      const resume = Promise.withResolvers()
      await a.exposeFunction("waitForWinner", () => {
        paused.resolve()
        return resume.promise
      })
      await Promise.all(
        [a, b].map((page) => page.goto(`http://127.0.0.1:${server.httpServer.address().port}/atomic-test`)),
      )
      const run = (page, options) =>
        page.evaluate(async (args) => (await import("/atomic-client.js")).run(args), { name, ...options })
      const first = run(a, { operation: delayed, conditional, delayed: true })
      await Promise.race([
        paused.promise,
        first.then(() => assert.fail("writer skipped the barrier")),
        new Promise((_, reject) => setTimeout(() => reject(new Error("writer never arrived")), 15000).unref()),
      ])
      const second = await run(b, { operation: winner, conditional: true })
      resume.resolve()
      assert.deepEqual([await first, second], [false, true])
      assert.equal(await run(a, { operation: "read" }), winner === "adopt" ? "B" : "miss")
      await Promise.all([a.close(), b.close()])
      console.log(engine.name(), name, "passed")
    }

    for (const kind of ["web", "atomic"]) {
      const [a, b] = await Promise.all([context.newPage(), context.newPage()])
      await Promise.all(
        [a, b].map((page) => page.goto(`http://127.0.0.1:${server.httpServer.address().port}/atomic-test`)),
      )
      await a.exposeFunction("replaceInput", async () => {
        const accepted = await b.evaluate(
          async (kind) => (await import("/atomic-client.js")).projection(kind, true),
          kind,
        )
        assert.equal(accepted, true)
      })
      const result = await a.evaluate(async (kind) => (await import("/atomic-client.js")).projection(kind, false), kind)
      assert.deepEqual(result, { before: "rebuilt", after: "rebuilt", delayed: kind === "web" })
      await Promise.all([a.close(), b.close()])
      console.log(engine.name(), kind, "warm projection passed")
    }

    const page = await context.newPage()
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/atomic-test`)
    // A second connection changes an epoch while the first tab is encoding.
    // The shipment deliberately omits the tag declared by its reservation.
    const writer = await context.newPage()
    await writer.goto(page.url())
    for (const [name, invalidated] of [
      ["origin", true],
      ["member-tag", true],
      ["catalog", true],
      ["unrelated", false],
      ['query:items:{"id":1}', true],
      ['query:items:other:{"id":1}', false],
    ]) {
      assert.equal(
        await page.evaluate(async () => (await import("/atomic-client.js")).run({ operation: "seed" })),
        true,
      )
      const reader = await context.newPage()
      await reader.goto(page.url())
      await reader.exposeFunction("expireDuringEncoding", async () => {
        const expired = await writer.evaluate(
          async (name) => (await import("/atomic-client.js")).run({ name, operation: "expire" }),
          name,
        )
        assert.equal(expired, true)
      })
      const key = "pending-" + name
      const decision = await reader.evaluate(
        async (name) => (await import("/atomic-client.js")).run({ name, operation: "encode" }),
        key,
      )
      const value = await page.evaluate(
        async (name) => (await import("/atomic-client.js")).run({ name, operation: "read" }),
        key,
      )
      assert.deepEqual([decision, value], invalidated ? ["Rejected", "miss"] : ["Stored", "shipped"])
      await reader.close()
    }
    await page.exposeFunction("expirePrice", async () => {
      const expired = await writer.evaluate(async () =>
        (await import("/atomic-client.js")).run({ name: "price", operation: "expire" }),
      )
      assert.equal(expired, true)
    })
    const result = await page.evaluate(async () => (await import("/atomic-client.js")).run({ operation: "family" }))
    assert.deepEqual(result, { changed: true, stable: true, stale: "Rejected", fresh: "Stored", cycle: "Rejected" })
    const catalog = await writer.evaluate(async () =>
      (await import("/atomic-client.js")).run({ name: "catalog-page", operation: "read" }),
    )
    assert.equal(catalog, "fresh")
    console.log(engine.name(), "family identity, retirement and circular publication passed")
    await writer.close()
    console.log(engine.name(), "expiry marker and reservation during encoding passed")
    const rollback = await page.evaluate(async () => {
      const { run } = await import("/atomic-client.js")
      const name = "abort-second-put"
      const put = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, "put")
      let writes = 0
      IDBObjectStore.prototype.put = function (...args) {
        if (++writes === 2) throw new DOMException("Quota exhausted", "QuotaExceededError")
        return Reflect.apply(put.value, this, args)
      }
      try {
        const accepted = await run({ name, operation: "adopt" })
        const revision = await run({ name, operation: "version" })
        return { writes, accepted, revision }
      } finally {
        Object.defineProperty(IDBObjectStore.prototype, "put", put)
      }
    })
    assert.deepEqual(rollback, { writes: 2, accepted: false, revision: "" })
    console.log(engine.name(), "transaction rollback passed")
  } finally {
    await browser.close()
  }
}

try {
  await server.listen()
  for (const engine of [chromium, webkit]) await check(engine)
} finally {
  await server.close()
}
