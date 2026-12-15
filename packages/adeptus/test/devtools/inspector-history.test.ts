import { Effect, Layer, Option } from "effect"
import { expect, it, vi } from "vitest"
import { Inspector, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const platform = Layer.merge(headless, layerMemory)
const routes = Route.tree([
  { path: "/", route: Route.define({ id: "home" }) },
  { path: "/other", route: Route.define({ id: "other" }) },
])

const mount = Effect.fnUntraced(function* (inspector: Inspector.RouterInspector, path: string) {
  const { backend } = yield* Navigation.makeMemory("https://app.test" + path)
  const router = yield* Router.make({ routes }).pipe(
    Effect.provideService(Navigation.Navigation, backend),
    Effect.provideService(Inspector.RouterInspector, inspector),
  )
  yield* router.firstScreen
  return router
})

it("skips handle attachment and history when inspection is disabled", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const attach = vi.fn(() => Effect.void)
        const router = yield* mount({ ...Inspector.noop, attach }, "/")
        yield* router.navigate("/other")
        expect(attach).not.toHaveBeenCalled()
        expect(router.stateAt(Infinity)).toEqual(Option.none())
      }).pipe(Effect.provide(platform)),
    ),
  ))

it("keeps each router's frames only for its scope", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const handles: Array<Inspector.RouterHandle> = []
        const inspector = {
          ...Inspector.noop,
          enabled: true,
          inspection: Inspector.inspection,
          attach: (handle: Inspector.RouterHandle) =>
            Effect.sync(() => {
              handles.push(handle)
            }),
        }
        const main = yield* mount(inspector, "/")
        const other = yield* Effect.scoped(
          Effect.gen(function* () {
            const router = yield* mount(inspector, "/other")
            expect(Option.map(router.stateAt(Infinity), (s) => s.screen.href)).toEqual(Option.some("/other"))
            expect(Option.map(main.stateAt(Infinity), (s) => s.screen.href)).toEqual(Option.some("/"))
            return router
          }),
        )
        expect(handles).toHaveLength(2)
        expect(other.stateAt(Infinity)).toEqual(Option.none())
        expect(handles[1]?.diffAt?.(0, Infinity)).toEqual([])
        yield* main.navigate("/other")
        expect(Option.map(main.stateAt(Infinity), (s) => s.screen.href)).toEqual(Option.some("/other"))
      }).pipe(Effect.provide(platform)),
    ),
  ))
