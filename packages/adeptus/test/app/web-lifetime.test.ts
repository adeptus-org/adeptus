// @vitest-environment happy-dom
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Scope } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import { Views } from "../../src/web/advanced"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

it("refuses a tree that mounts one route twice, and reads the router only by its own tree", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const a = Route.define({ id: "a", load: () => Effect.succeed("a") })
        const b = Route.define({ id: "b", load: () => Effect.succeed("b") })
        const ready = () => document.createElement("p")
        const site = WebRouter.define({
          router: routerOf([
            { path: "/a", route: a },
            { path: "/b", route: b },
          ]),
          pages: {
            a: { views: { ready } },
            b: { views: { ready } },
          },
        })
        const built = yield* Layer.build(
          WebRouter.layer(site, { root: document.createElement("main") }).pipe(
            Layer.provide(
              WebRouter.platform({ navigation: Navigation.layerMemory("https://app.test/b"), cache: Caches.memory }),
            ),
          ),
        )
        // The same route twice is no tree: a link to it could not say where.
        expect(() =>
          WebRouter.define({
            router: routerOf([
              { path: "/a", route: a },
              { path: "/c", route: a },
            ]),
            pages: { a: { views: { ready } } },
          }),
        ).toThrow(expect.objectContaining({ _tag: "InvalidTree", repeated: ["a"] }))
        // The same routes under another router: another service, not in this mount.
        const another = WebRouter.define({
          router: routerOf([
            { path: "/a", route: a },
            { path: "/b", route: b },
          ]),
          pages: { a: { views: { ready } }, b: { views: { ready } } },
        })
        expect(Option.isNone(Context.getOption(built, another.router))).toBe(true)
        expect(Option.isSome(Context.getOption(built, site.router))).toBe(true)
      }).pipe(Effect.scoped),
      headless,
    ),
  ))

it("keeps a fragment frame's subscriptions through Loading → Ready and ends them on unmount", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const loaded = yield* Deferred.make<void>()
        const ready = Promise.withResolvers<void>()
        const route = Route.define({
          id: "page",
          load: () => Deferred.await(loaded),
          actions: ({ action }) => ({ save: action({ run: () => Effect.void }) }),
        })
        const statuses: Array<string> = []
        const frames: Array<AbortSignal> = []
        const site = WebRouter.define({
          router: routerOf([{ path: "/p", route: route }]),
          pages: {
            page: {
              views: {
                frame: (props) => {
                  frames.push(props.signal)
                  props.actionState(route, "save", (state) => statuses.push(state._tag))
                  const frame = document.createDocumentFragment()
                  const slot = document.createElement("div")
                  slot.dataset.routerSlot = ""
                  frame.append(document.createElement("header"), slot)
                  return frame
                },
                ready: () => {
                  ready.resolve()
                  return document.createElement("p")
                },
              },
            },
          },
        })
        const scope = yield* Scope.make()
        const built = yield* Layer.buildWithScope(
          WebRouter.layer(site, { root: document.createElement("main") }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/p") }),
            ),
          ),
          scope,
        )
        const router = yield* wholeRouter(site.router).pipe(Effect.provide(built))
        expect(router.snapshot().screen._tag).toBe("Loading")
        yield* Deferred.succeed(loaded, undefined)
        yield* Effect.promise(() => ready.promise)
        yield* router.act(route, "save", "/p")
        expect(frames.length).toBe(1)
        expect(frames[0]!.aborted).toBe(false)
        expect(statuses).toEqual(["Idle", "Pending", "Succeeded"])
        yield* Scope.close(scope, Exit.void)
        expect(frames[0]!.aborted).toBe(true)
      }),
      headless,
    ),
  ))

it("abandons an unmounted lazy import and allows a live reader to install its own result", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const route = Route.define({ id: "page", load: () => Effect.succeed("p") })
      const first = Promise.withResolvers<Page.View<typeof route>>()
      const second = Promise.withResolvers<Page.View<typeof route>>()
      const started = Promise.withResolvers<void>()
      const table = Views.make(Route.tree([{ path: "/", route: route }]), {
        page: {
          view: {
            ready: Page.lazy(() => {
              if (loads++ === 0) {
                started.resolve()
                return first.promise
              }
              return second.promise
            }),
          },
        },
      })
      let loads = 0
      const slot = Option.getOrThrow(table.of("page")).ready
      const owner = yield* Scope.make()
      yield* Effect.forkIn(slot.load, owner)
      yield* Effect.promise(() => started.promise)
      yield* Scope.close(owner, Exit.void)
      const current = yield* Effect.forkChild(slot.load, { startImmediately: true })
      expect(loads).toBe(2)
      const alsoCurrent = yield* Effect.forkChild(slot.load, { startImmediately: true })
      expect(loads).toBe(2)
      yield* Fiber.interrupt(current)
      const obsolete = () => document.createElement("aside")
      first.resolve(obsolete)
      yield* Effect.promise(() => first.promise.then(() => undefined))
      expect(slot.now()).toEqual(Option.none())
      const fresh = () => document.createElement("main")
      second.resolve(fresh)
      // The module's function arrives as a view of the DOM family, drawing with it.
      expect(yield* Fiber.join(alsoCurrent)).toEqual({ _tag: "DomView", draw: fresh })
      expect(slot.now()).toEqual(Option.some({ _tag: "DomView", draw: fresh }))
    }),
  ))
