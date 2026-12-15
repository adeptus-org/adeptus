import { Context, Data, Deferred, Effect, Fiber, Layer, Schema, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { Journal, Query, Route, Router } from "../../src"
import { entryKey } from "../../src/core/query/Key"
import { Renderer, type Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as ViewRegistry from "../../src/screen/view/ViewRegistry"
import { Page } from "../../src/web"
import type { ReceivedLate } from "../../src/core/ServerPayload"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

const codec = Schema.toCodecJson(Journal.RouterEvent)

const streamQuery = Query.define("diag/StreamItem", {
  args: { id: Schema.String },
  success: Schema.Struct({ label: Schema.String }),
  fetch: ({ id }) => Effect.succeed({ label: `client:${id}` }),
})

const makeLateRouter = (pendingKey: Store.DataKey, late: Stream.Stream<ReceivedLate>) =>
  Effect.gen(function* () {
    const page = Route.define({
      id: "page",
      load: () => Effect.succeed("ready"),
      resources: () => ({ item: Route.query(streamQuery, { id: "1" }) }),
    })
    const tree = Route.tree([{ path: "/", route: page }])
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({
      routes: tree,
      hydrate: {
        identity: "",
        render: "render-1",
        entries: [],
        pending: [{ key: pendingKey, query: "diag/StreamItem" }],
        late,
      },
    }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
    return router
  })

const makeServices = (journal: Journal.Kept) =>
  storeLayer.pipe(
    Layer.provideMerge(KeyValueStore.layerMemory),
    Layer.merge(headless),
    Layer.merge(Layer.succeed(Journal.RouterJournal, journal)),
  )

const withServices = <A, E, R>(journal: Journal.Kept, program: Effect.Effect<A, E, R>) => {
  const services = makeServices(journal)
  return Effect.scoped(Effect.provide(program as Effect.Effect<A, E, Layer.Success<typeof services>>, services))
}

describe("LateEntrySettled and ModuleLoaded journal events", () => {
  it.effect("records LateEntrySettled(arrived) when a streamed pending entry arrives", () =>
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const key = yield* entryKey(streamQuery.definition, { id: "1" })

      yield* withServices(
        journal,
        Effect.gen(function* () {
          const gate = yield* Deferred.make<void>()
          const late: Stream.Stream<ReceivedLate> = Stream.fromEffect(
            Effect.gen(function* () {
              yield* Deferred.await(gate)
              return {
                render: "render-1",
                identity: "",
                receivedAt: 25,
                entry: {
                  key,
                  query: "diag/StreamItem",
                  lifetime: { freshFor: 60_000, usableFor: 60_000 },
                  result: { _tag: "Success" as const, value: { label: "from-ssr" } },
                },
              }
            }),
          )
          yield* makeLateRouter(key, late)
          yield* TestClock.adjust("25 millis")
          yield* Deferred.succeed(gate, undefined)
          yield* Effect.yieldNow
          yield* TestClock.adjust("5 millis")
          yield* Effect.yieldNow
        }),
      )

      const events = yield* journal.events
      const settled = events.filter(
        (e): e is Extract<Journal.RouterEvent, { readonly _tag: "LateEntrySettled" }> => e._tag === "LateEntrySettled",
      )
      expect(settled).toHaveLength(1)
      expect(settled[0]).toMatchObject({ key, query: "diag/StreamItem", outcome: "arrived", millis: 25 })

      // JSON round-trip
      const encoded = JSON.parse(JSON.stringify(Schema.encodeSync(codec)(settled[0])))
      expect(Schema.decodeUnknownSync(codec)(encoded)).toEqual(settled[0])
    }),
  )

  it.effect("records LateEntrySettled(released) when the late stream ends without delivering the entry", () =>
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const key = yield* entryKey(streamQuery.definition, { id: "1" })

      yield* withServices(
        journal,
        Effect.gen(function* () {
          yield* makeLateRouter(key, Stream.empty)
          yield* TestClock.adjust("10 millis")
          yield* Effect.yieldNow
        }),
      )

      const events = yield* journal.events
      const settled = events.filter(
        (e): e is Extract<Journal.RouterEvent, { readonly _tag: "LateEntrySettled" }> => e._tag === "LateEntrySettled",
      )
      expect(settled).toHaveLength(1)
      expect(settled[0]).toMatchObject({ key, query: "diag/StreamItem", outcome: "released" })
    }),
  )

  it.effect("records LateEntrySettled(expired) when a pending key is invalidated before arriving", () =>
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const key = yield* entryKey(streamQuery.definition, { id: "1" })

      yield* withServices(
        journal,
        Effect.gen(function* () {
          const router = yield* makeLateRouter(key, Stream.fromEffect(Effect.never))
          yield* TestClock.adjust("15 millis")
          yield* router.store.expire([key])
          yield* Effect.yieldNow
        }),
      )

      const events = yield* journal.events
      const settled = events.filter(
        (e): e is Extract<Journal.RouterEvent, { readonly _tag: "LateEntrySettled" }> => e._tag === "LateEntrySettled",
      )
      expect(settled).toHaveLength(1)
      expect(settled[0]).toMatchObject({ key, query: "diag/StreamItem", outcome: "expired", millis: 15 })
    }),
  )

  it.effect("records ModuleLoaded once when a lazy view imports", () =>
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const lazyPage = Route.define({ id: "lazy-page", load: () => Effect.succeed("lazy") })
      const tree = Route.tree([
        { path: "/", route: home },
        { path: "/lazy", route: lazyPage },
      ])

      let resolveImport!: (view: () => unknown) => void
      const lazyView = Page.lazy(
        () =>
          new Promise<() => unknown>((resolve) => {
            resolveImport = resolve
          }),
      )
      const views = ViewRegistry.make(tree, {
        home: { view: { ready: () => null } },
        "lazy-page": { view: { ready: lazyView } },
      })
      const rendererLayer = Layer.succeed(Renderer.Renderer, {
        prepare: views.prepare,
        show: (_change, apply) => apply,
      })

      const services = storeLayer.pipe(
        Layer.provideMerge(KeyValueStore.layerMemory),
        Layer.merge(headless),
        Layer.merge(rendererLayer),
        Layer.merge(Layer.succeed(Journal.RouterJournal, journal)),
      )

      yield* Effect.scoped(
        Effect.provide(
          Effect.gen(function* () {
            const memory = yield* Navigation.makeMemory("https://app.test/")
            const router = yield* Router.make({ routes: tree }).pipe(
              Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
            )
            yield* Effect.yieldNow
            const navFiber = yield* Effect.forkScoped(router.navigate("/lazy"))
            yield* Effect.yieldNow
            yield* TestClock.adjust("40 millis")
            resolveImport(() => null)
            yield* Effect.yieldNow
            yield* Effect.promise(() => Promise.resolve())
            yield* Effect.yieldNow
            yield* Fiber.await(navFiber)
            // Navigating back and returning to /lazy uses the cached module (no second ModuleLoaded)
            yield* router.navigate("/")
            yield* router.navigate("/lazy")
          }),
          services,
        ),
      )

      const events = yield* journal.events
      const loaded = events.filter(
        (e): e is Extract<Journal.RouterEvent, { readonly _tag: "ModuleLoaded" }> => e._tag === "ModuleLoaded",
      )
      expect(loaded).toHaveLength(1)
      expect(loaded[0]).toMatchObject({ route: "lazy-page", millis: 40 })

      // JSON round-trip
      const encoded = JSON.parse(JSON.stringify(Schema.encodeSync(codec)(loaded[0])))
      expect(Schema.decodeUnknownSync(codec)(encoded)).toEqual(loaded[0])
    }),
  )

  it.effect("records RenderPhaseRecorded(decode) during SSR payload adoption", () =>
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const key = yield* entryKey(streamQuery.definition, { id: "ssr" })
      const page = Route.define({
        id: "page",
        query: () => Route.query(streamQuery, { id: "ssr" }),
      })
      const tree = Route.tree([{ path: "/", route: page }])

      yield* withServices(
        journal,
        Effect.gen(function* () {
          const memory = yield* Navigation.makeMemory("https://app.test/")
          yield* Router.make({
            routes: tree,
            hydrate: {
              identity: "",
              render: "render-ssr",
              entries: [
                {
                  key,
                  query: "diag/StreamItem",
                  lifetime: { freshFor: 60_000, usableFor: 60_000 },
                  result: { _tag: "Success", value: { label: "ssr-value" } },
                },
              ],
            },
          }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
          yield* Effect.yieldNow
        }),
      )

      const events = yield* journal.events
      const phases = events.filter(
        (e): e is Extract<Journal.RouterEvent, { readonly _tag: "RenderPhaseRecorded" }> =>
          e._tag === "RenderPhaseRecorded" && e.phase === "decode",
      )
      expect(phases.length).toBeGreaterThanOrEqual(1)
      expect(phases[0]).toMatchObject({ phase: "decode", label: key })

      const encoded = JSON.parse(JSON.stringify(Schema.encodeSync(codec)(phases[0])))
      expect(Schema.decodeUnknownSync(codec)(encoded)).toEqual(phases[0])
    }),
  )

  it.effect("captures structured Effect Cause (typed Fail and unexpected Die) on LoaderEnded", () =>
    Effect.gen(function* () {
      class BoomError extends Data.TaggedError("BoomError")<{
        readonly message: string
      }> {}

      const journal = yield* Journal.make()
      const home = Route.define({ id: "home", load: () => Effect.succeed("ok") })
      const failRoute = Route.define({
        id: "fail-route",
        load: () => Effect.fail(new BoomError({ message: "domain failure" })),
      })
      const dieRoute = Route.define({
        id: "die-route",
        load: () => Effect.die(new Error("unexpected crash")),
      })
      const tree = Route.tree([
        { path: "/", route: home },
        { path: "/fail", route: failRoute },
        { path: "/die", route: dieRoute },
      ])

      yield* withServices(
        journal,
        Effect.gen(function* () {
          const memory = yield* Navigation.makeMemory("https://app.test/")
          const router = yield* Router.make({ routes: tree }).pipe(
            Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
          )
          yield* Effect.yieldNow
          yield* Effect.ignore(router.navigate("/fail"))
          yield* Effect.ignore(router.navigate("/die"))
        }),
      )

      const events = yield* journal.events
      const failEnded = events.find(
        (e): e is Extract<Journal.RouterEvent, { readonly _tag: "LoaderEnded" }> =>
          e._tag === "LoaderEnded" && e.route === "fail-route",
      )
      expect(failEnded?.outcome).toBe("failure")
      expect(failEnded?.cause?.[0]).toMatchObject({ kind: "fail", tag: "BoomError", message: "domain failure" })

      const dieEnded = events.find(
        (e): e is Extract<Journal.RouterEvent, { readonly _tag: "LoaderEnded" }> =>
          e._tag === "LoaderEnded" && e.route === "die-route",
      )
      expect(dieEnded?.outcome).toBe("failure")
      expect(dieEnded?.cause?.[0]).toMatchObject({ kind: "die", message: "unexpected crash" })

      const encoded = JSON.parse(JSON.stringify(Schema.encodeSync(codec)(failEnded!)))
      expect(Schema.decodeUnknownSync(codec)(encoded)).toEqual(failEnded)
    }),
  )

  it.effect("times each Layer of a branch separately in ScopeChanged", () =>
    Effect.gen(function* () {
      class Parent extends Context.Service<Parent, number>()("diag/Parent") {}
      class Child extends Context.Service<Child, number>()("diag/Child") {}
      const layout = Route.define({
        id: "parent",
        provides: Layer.effect(Parent, Effect.as(Effect.sleep("15 millis"), 1)),
      })
      const child = Route.define({ id: "child", provides: Layer.effect(Child, Effect.as(Effect.sleep("7 millis"), 2)) })
      const page = Route.define({ id: "page", load: () => Effect.succeed("ready") })
      const routes = Route.tree([{ path: "/", layout, children: [{ path: "child", layout: child, index: page }] }])
      const journal = yield* Journal.make()
      yield* withServices(
        journal,
        Effect.gen(function* () {
          const first = yield* Effect.forkScoped(
            Effect.flatMap(Router.make({ routes }), (router) => router.firstScreen).pipe(
              Effect.provide(Navigation.layerMemory("https://app.test/child")),
            ),
          )
          yield* TestClock.adjust("25 millis")
          yield* Fiber.join(first)
        }),
      )
      const opened = (yield* journal.events).flatMap((event) =>
        event._tag === "ScopeChanged" && event.action === "opened" ? [[event.route, event.millis]] : [],
      )
      expect(opened).toEqual([
        ["parent", 15],
        ["child", 7],
      ])
    }),
  )

  it.effect("does not record a child scope when a parent guard refuses the branch", () =>
    Effect.gen(function* () {
      const layout = Route.define({ id: "parent", guard: () => Effect.fail("denied") })
      const page = Route.define({
        id: "child",
        guard: () => Effect.void,
        provides: Layer.effectDiscard(Effect.void),
        load: () => Effect.void,
      })
      const routes = Route.tree([{ path: "/", layout, index: page }])
      const journal = yield* Journal.make()
      yield* withServices(
        journal,
        Effect.flatMap(Router.make({ routes }), (router) => router.firstScreen).pipe(
          Effect.provide(Navigation.layerMemory("https://app.test/")),
        ),
      )
      const events = yield* journal.events
      expect(events.filter((event) => event._tag === "GuardEvaluated")).toMatchObject([
        { route: "parent", outcome: "refuse" },
      ])
      expect(events.filter((event) => event._tag === "ScopeChanged" && event.route === "child")).toEqual([])
    }),
  )

  it.effect("records Layer build timing and provided service keys on ScopeChanged", () =>
    Effect.gen(function* () {
      class ProvidedSvc extends Context.Service<ProvidedSvc, { readonly value: number }>()("diag/ProvidedSvc") {
        static readonly layer = Layer.effect(ProvidedSvc, Effect.as(Effect.sleep("15 millis"), { value: 42 }))
      }

      const journal = yield* Journal.make()
      const layout = Route.define({
        id: "scoped-layout",
        provides: ProvidedSvc.layer,
      })
      const page = Route.define({
        id: "scoped-page",
        load: () => Effect.map(ProvidedSvc, (svc) => svc.value),
      })
      const tree = Route.tree([{ path: "/", layout, index: page }])

      yield* withServices(
        journal,
        Effect.gen(function* () {
          const memory = yield* Navigation.makeMemory("https://app.test/")
          const fiber = yield* Effect.forkScoped(
            Router.make({ routes: tree }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend))),
          )
          yield* Effect.yieldNow
          yield* TestClock.adjust("20 millis")
          yield* Effect.yieldNow
          yield* Fiber.await(fiber)
        }),
      )

      const events = yield* journal.events
      const opened = events.find(
        (e): e is Extract<Journal.RouterEvent, { readonly _tag: "ScopeChanged" }> =>
          e._tag === "ScopeChanged" && e.route === "scoped-layout" && e.action === "opened",
      )
      expect(opened).toBeDefined()
      expect(opened?.millis).toBe(15)
      expect(opened?.services).toContain("diag/ProvidedSvc")
    }),
  )
})
