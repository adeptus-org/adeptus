// The context the router captures as it is made holds that fiber's Scope and parent
// span. Provided to a load, a guard or an action as captured, they took the place of
// the running fiber's.
import { Effect, Layer, Option, Schema, Scope, Tracer } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const app = Layer.merge(layerMemory, Navigation.layerMemory("https://example.test/"))
const home = Route.define({ id: "home", load: () => Effect.void })

/** The names of the spans over the one given, nearest first. */
const namesOver = (span: Tracer.AnySpan): ReadonlyArray<string> => {
  const names: Array<string> = []
  let at: Tracer.AnySpan | undefined = span
  while (at !== undefined && at._tag === "Span") {
    names.push(at.name)
    at = Option.getOrUndefined(at.parent)
  }
  return names
}

it("releases what a loader acquires when its load ends, not when the router stops", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const events: Array<string> = []
        const item = Route.define({
          id: "item",
          params: Schema.Struct({ id: Schema.String }),
          load: ({ params }) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                events.push(`open ${params.id}`)
                return params.id
              }),
              (id) =>
                Effect.sync(() => {
                  events.push(`close ${id}`)
                }),
            ),
        })
        const routerScope = yield* Scope.make()
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/item/:id", route: item },
          ]),
        }).pipe(Scope.provide(routerScope))
        yield* router.firstScreen
        yield* router.navigate("/item/1")
        expect(events).toEqual(["open 1", "close 1"])
        yield* router.navigate("/item/2")
        yield* router.navigate("/item/3")
        expect(events).toEqual(["open 1", "close 1", "open 2", "close 2", "open 3", "close 3"])
        yield* Scope.close(routerScope, yield* Effect.exit(Effect.void))
        expect(events).toHaveLength(6)
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("a loader's span hangs from its load's span, never from the span the router was made in", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const seen: Array<ReadonlyArray<string>> = []
        const item = Route.define({
          id: "item",
          load: () =>
            Effect.gen(function* () {
              seen.push(namesOver(yield* Effect.currentSpan))
            }).pipe(Effect.withSpan("user.load")),
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/item", route: item },
          ]),
        }).pipe(Effect.withSpan("app.start"))
        yield* router.firstScreen
        yield* router.navigate("/item").pipe(Effect.withSpan("user.click"))
        expect(seen).toHaveLength(1)
        const names = seen[0]!
        expect(names[0]).toBe("user.load")
        expect(names.slice(1, 4)).toEqual(["Store.load", "Store.read", "Router.load"])
        // The navigation is the root of its own trace: its decision, then what it decides.
        expect(names.slice(-2)).toEqual(["Router.decideAttempt", "Router.decide"])
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("a guard's span hangs from the navigation that runs it", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const seen: Array<ReadonlyArray<string>> = []
        const guarded = Route.define({
          id: "guarded",
          load: () => Effect.void,
          guard: () =>
            Effect.gen(function* () {
              seen.push(namesOver(yield* Effect.currentSpan))
            }).pipe(Effect.withSpan("user.guard")),
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/guarded", route: guarded },
          ]),
        }).pipe(Effect.withSpan("app.start"))
        yield* router.firstScreen
        yield* router.navigate("/guarded")
        expect(seen).toHaveLength(1)
        expect(seen[0]![0]).toBe("user.guard")
        expect(seen[0]![1]).toBe("Route.openBranch")
        expect(seen[0]).not.toContain("Router.make")
        expect(seen[0]).not.toContain("app.start")
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("releases what an action acquires when the action ends, under the action's span", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const events: Array<string> = []
        const seen: Array<ReadonlyArray<string>> = []
        const page = Route.define({
          id: "page",
          load: () => Effect.void,
          actions: ({ action }) => ({
            save: action({
              run: () =>
                Effect.gen(function* () {
                  yield* Effect.acquireRelease(
                    Effect.sync(() => events.push("open")),
                    () => Effect.sync(() => events.push("close")),
                  )
                  seen.push(namesOver(yield* Effect.currentSpan))
                  return "saved"
                }).pipe(Effect.withSpan("user.save")),
            }),
          }),
        })
        const routerScope = yield* Scope.make()
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/page", route: page },
          ]),
        }).pipe(Scope.provide(routerScope), Effect.withSpan("app.start"))
        yield* router.firstScreen
        yield* router.navigate("/page")
        expect(yield* router.act(page, "save", "/page")).toBe("saved")
        expect(events).toEqual(["open", "close"])
        expect(seen[0]![0]).toBe("user.save")
        expect(seen[0]![1]).toBe("Router.performAction")
        expect(seen[0]).not.toContain("Router.make")
        expect(seen[0]).not.toContain("app.start")
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("a query's fetcher runs under its reader's span, not its Layer's", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const seen: Array<ReadonlyArray<string>> = []
      class Answer extends Query.Service<Answer>()("test/captured-context/Answer", { success: Schema.Number }) {
        static readonly layer = this.toLayer(() =>
          Effect.gen(function* () {
            seen.push(namesOver(yield* Effect.orDie(Effect.currentSpan)))
            return 42
          }).pipe(Effect.withSpan("user.fetch")),
        )
      }
      const layerScope = yield* Scope.make()
      const built = yield* Layer.buildWithScope(Layer.merge(layerMemory, Answer.layer), layerScope).pipe(
        Effect.withSpan("app.layers"),
      )
      expect(yield* Answer.get({}).pipe(Effect.withSpan("user.read"), Effect.provide(built))).toBe(42)
      expect(seen[0]).toEqual(["user.fetch", "Store.load", "Store.read", "user.read"])
    }).pipe(Effect.scoped),
  ))
