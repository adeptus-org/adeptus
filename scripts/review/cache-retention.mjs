import assert from "node:assert/strict"
import { setImmediate as nextTurn } from "node:timers/promises"
import { Effect, ManagedRuntime } from "effect"
import { createServer } from "vite"

// Loaded through Vite, which resolves the router's own extensionless imports.
const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom", logLevel: "error" })
const Store = await vite.ssrLoadModule("/src/router/core/Store.ts")

const runtime = ManagedRuntime.make(Store.layerMemory)
const subject = [], control = []
const count = 100
await runtime.runPromise(Effect.gen(function* () {
  const cache = yield* Store.Store
  for (let id = 0; id < count; id++) {
    const params = { id }
    const unrelated = { id }
    subject.push(new WeakRef(params))
    control.push(new WeakRef(unrelated))
    yield* cache.read(`once:${id}`, {
      force: false, staleMillis: 0,
      // The result contains only the number; the parameter object can only be retained by the loader.
      load: Effect.sync(() => params.id),
      freshness: () => ({ keep: false, freshFor: 0, staleFor: 0 }),
    })
  }
}))
for (let attempt = 0; attempt < 5; attempt++) { await nextTurn(); global.gc() }
const alive = refs => refs.filter(ref => ref.deref() !== undefined).length
const result = { visits: count, noStoreParamsAlive: alive(subject), controlAlive: alive(control) }
console.log(result)
await runtime.dispose()
await vite.close()
assert.equal(result.controlAlive, 0, "control must confirm a collection")
assert.equal(result.noStoreParamsAlive, 0, "completed no-store loads must release their request context")
