import assert from "node:assert/strict"
import { setImmediate as nextTurn } from "node:timers/promises"
import { Effect, Exit, Layer, ManagedRuntime, Option, Schema, Scope } from "effect"
import { Window } from "happy-dom"
import { Renderer, Store } from "@adeptus/core/advanced"
import * as Navigation from "@adeptus/core/navigation"
import { Route, Router, Session } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"

const runtime = ManagedRuntime.make(
  Layer.mergeAll(
    Store.layer.pipe(Layer.provideMerge(Store.ports(Cache.memory))),
    Navigation.layerMemory("https://test.local/"),
    Session.anonymous,
    Renderer.headless,
  ),
)
const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
const detail = Route.define({
  id: "item",
  params: Schema.Struct({ id: Schema.String }),
  load: () => Effect.succeed("item"),
  actions: ({ action }) => ({ save: action({ input: Schema.Struct({}), run: () => Effect.succeed("saved") }) }),
})
// Keep the router alive when collecting: its per-intent summary outlives the page.
const routerScope = await Effect.runPromise(Scope.make())
const routes = Route.tree([
  { path: "/", route: home },
  { path: "/item/:id", route: detail },
])
const router = await runtime.runPromise(Router.make({ routes }).pipe(Scope.provide(routerScope)))
await runtime.runPromise(router.firstScreen)
const { document } = new Window()
const buttons = []
const subject = [],
  control = []
const count = 100
await runtime.runPromise(
  Effect.gen(function* () {
    const cache = yield* Store.Store
    for (let id = 0; id < count; id++) {
      const params = { id }
      const unrelated = { id }
      subject.push(new WeakRef(params))
      control.push(new WeakRef(unrelated))
      yield* cache.read(`once:${id}`, {
        force: false,
        staleMillis: 0,
        // The result contains only the number; the parameter object can only be retained by the loader.
        load: Effect.sync(() => params.id),
        freshness: () => Option.some({ keep: false, freshFor: 0, staleFor: 0 }),
      })
    }
  }),
)
async function visitAndSubmit(id) {
  const path = `/item/${id}`
  await runtime.runPromise(router.navigate(path))
  const button = document.createElement("button")
  button.textContent = "Save"
  document.body.appendChild(button)
  const form = new FormData()
  form.set("intent", "save")
  await runtime.runPromise(router.submit(path, form, button))
  assert.equal(router.snapshot().runs[0].source, button)
  button.remove()
  buttons.push(new WeakRef(button))
  await runtime.runPromise(router.navigate("/"))
  assert.equal(router.snapshot().runs.length, 0)
}
for (let id = 0; id < 8; id++) await visitAndSubmit(id)
for (let attempt = 0; attempt < 5; attempt++) {
  await nextTurn()
  global.gc()
}
const alive = (refs) => refs.filter((ref) => ref.deref() !== undefined).length
const result = {
  visits: count,
  noStoreParamsAlive: alive(subject),
  controlAlive: alive(control),
  detachedActionButtonsAlive: alive(buttons),
}
console.log(result)
assert.equal(Object.keys(router.snapshot().actions).length, buttons.length)
await Effect.runPromise(Scope.close(routerScope, Exit.void))
await runtime.dispose()
assert.equal(result.controlAlive, 0, "control must confirm a collection")
assert.equal(result.detachedActionButtonsAlive, 0, "settled action summaries must release detached submitters")
assert.equal(result.noStoreParamsAlive, 0, "completed no-store loads must release their request context")
