// The single-page build keeps its tasks in the browser: a write survives a reload,
// and a refused field is said by name before anything is written.
import { Effect, Exit, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Router, Session } from "@adeptus/core"
import { Renderer, Store } from "@adeptus/core/advanced"
import { layerMemory } from "@adeptus/core/navigation"
import { expect, it } from "vite-plus/test"
import { app, home, tasksIn } from "../spa/src/app"

/** One page load of the app over a given localStorage. */
const open = Effect.gen(function* () {
  const router = yield* Router.make({ routes: app.tree })
  yield* router.firstScreen
  return router
}).pipe(
  Effect.provide(Layer.mergeAll(layerMemory("https://tasks.test/"), Session.anonymous, Store.none, Renderer.headless)),
)

it("keeps created, completed and deleted tasks across a reload", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const first = yield* open
      yield* first.act(home, "create", "/", { title: " Water the ferns ", due: "2026-12-20" })
      yield* first.act(home, "create", "/", { title: "Return the library books", due: "" })
      yield* first.act(home, "toggle", "/", { id: "1", done: "true" })
      yield* first.act(home, "remove", "/", { id: "2" })

      const reloaded = yield* open
      expect((yield* reloaded.state).screen).toMatchObject({
        _tag: "Ready",
        data: [{ id: "1", title: "Water the ferns", due: "2026-12-20", done: true }],
      })
    }).pipe(Effect.scoped, Effect.provide(tasksIn(KeyValueStore.layerMemory))),
  ))

it("refuses an empty title and an impossible date without writing", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* open
      const refused = yield* Effect.exit(router.act(home, "create", "/", { title: "", due: "2026-02-30" }))
      expect(Exit.isFailure(refused)).toBe(true)
      expect(JSON.stringify(refused)).toContain("Give the task a title.")
      expect(JSON.stringify(refused)).toContain("Use a date such as 2026-12-31.")
      expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", data: [] })
    }).pipe(Effect.scoped, Effect.provide(tasksIn(KeyValueStore.layerMemory))),
  ))
