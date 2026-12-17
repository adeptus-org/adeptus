// Exercise the built public package with separate IndexedDB connections.
// Only the attempted commit in the first tab waits at the barrier.
import assert from "node:assert/strict"
import { chromium, webkit } from "playwright"
import { createServer } from "vite"

const client = `
import { Effect, HashMap, Layer, Option, Schema } from "effect"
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
    if (operation === "expire") {
      const marker = Store.DataKey.make("0::expiries")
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
    for (const name of ["catalog", "unrelated"]) {
      assert.equal(
        await page.evaluate(
          async (name) => (await import("/atomic-client.js")).run({ name, operation: "expire" }),
          name,
        ),
        true,
      )
    }
    console.log(engine.name(), "expiry marker passed")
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
