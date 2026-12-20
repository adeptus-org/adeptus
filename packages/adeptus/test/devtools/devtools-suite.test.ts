// Tests for the upgraded devtools architecture: enriched journal events, Chaos &
// Concurrency Lab, deep inspection snapshots (cache graph, optimistic overlays, scopes),
// Vitest regression codegen, and replay outline diff.
import { Context, Effect, Fiber, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { Inspector, Journal, NavigationId, Query, Replay, Route, Router } from "../../src"
import { entryKey } from "../../src/core/query/Key"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { RouterService, RoutesOfTree } from "../../src"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

class Viewer extends Context.Service<Viewer, { readonly name: string }>()("test/Viewer") {}

function makeApp() {
  const server = { base: 10, failAction: false }
  class BaseQuery extends Query.Service<BaseQuery>()("test/devtools/Base", {
    success: Schema.Number,
    staleTime: "1 hour",
  }) {
    static readonly layer = this.toLayer(() => Effect.suspend(() => Effect.as(Effect.sleep("10 millis"), server.base)))
  }
  class DerivedQuery extends Query.Service<DerivedQuery>()("test/devtools/Derived", {
    success: Schema.Number,
    staleTime: "1 hour",
  }) {
    static readonly layer = this.toLayer(() => Effect.map(BaseQuery.get({}), (n) => n * 2).pipe(Effect.orDie))
  }

  const guarded = Route.define({
    id: "dashboard",
    guard: ({ url }) =>
      Effect.asVoid(Effect.when(Route.redirect("/login"), Effect.succeed(url.searchParams.get("deny") === "1"))),
    provides: Layer.succeed(Viewer, { name: "Ada" }),
    query: () => Route.query(DerivedQuery, {}),
    actions: ({ action }) => ({
      bump: action({
        optimistic: ({ data }) => data + 100,
        run: () =>
          Effect.gen(function* () {
            yield* Effect.sleep("20 millis")
            if (server.failAction) return yield* Effect.fail("boom")
            server.base += 1
          }),
        invalidates: () => [Route.query(BaseQuery, {})],
      }),
    }),
  })

  const login = Route.define({ id: "login", load: () => Effect.succeed("please-login") })
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  const tree = Route.tree([
    { path: "/", route: home },
    { path: "/dashboard", route: guarded },
    { path: "/login", route: login },
  ])
  const layers = Layer.provideMerge(DerivedQuery.layer, BaseQuery.layer)
  return { server, tree, layers, BaseQuery, DerivedQuery }
}

type AppRoutes = RoutesOfTree<ReturnType<typeof makeApp>["tree"]>

const form = (intent: string) => {
  const data = new FormData()
  data.set("intent", intent)
  return data
}

const runApp = <A>(
  app: ReturnType<typeof makeApp>,
  journal: Journal.RouterJournal,
  inspector: Inspector.RouterInspector,
  chaos: Inspector.ChaosController,
  body: (router: RouterService<AppRoutes>) => Effect.Effect<A, unknown, import("effect").Scope.Scope>,
) => {
  const program = Effect.gen(function* () {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes: app.tree }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* Effect.sleep("30 millis")
    return yield* body(router)
  })
  const services = storeLayer.pipe(
    Layer.provideMerge(KeyValueStore.layerMemory),
    Layer.merge(headless),
    Layer.provideMerge(app.layers),
    Layer.merge(Layer.succeed(Journal.RouterJournal, journal)),
    Layer.merge(Layer.succeed(Inspector.RouterInspector, inspector)),
    Layer.merge(Layer.succeed(Inspector.RouterChaos, chaos)),
  )
  return Effect.scoped(Effect.provide(program, services))
}

describe("devtools architecture suite", () => {
  it.effect("emits CacheHit, GuardEvaluated, ScopeChanged, and OptimisticUpdated with full Schema roundtrip", () =>
    Effect.gen(function* () {
      const app = makeApp()
      const journal = yield* Journal.make()
      yield* runApp(app, journal, Inspector.noop, Inspector.noopChaos, (router) =>
        Effect.gen(function* () {
          // Guard redirect
          yield* router.navigate("/dashboard?deny=1")
          // Guard allow + scope opened + loader run
          yield* router.navigate("/dashboard")
          // Navigate away and back -> CacheHit!
          yield* router.navigate("/")
          yield* router.navigate("/dashboard")
          // Optimistic action -> apply + keep
          yield* router.submit("/dashboard", form("bump"))
          yield* Effect.sleep("60 millis")
        }),
      )

      const events = yield* journal.events
      const tags = new Set(events.map((e) => e._tag))
      expect(tags.has("GuardEvaluated")).toBe(true)
      expect(tags.has("ScopeChanged")).toBe(true)
      expect(tags.has("CacheHit")).toBe(true)
      expect(tags.has("OptimisticUpdated")).toBe(true)

      expect(events.some((e) => e._tag === "GuardEvaluated" && e.outcome === "redirect" && e.target === "/login")).toBe(
        true,
      )
      expect(events.some((e) => e._tag === "GuardEvaluated" && e.outcome === "allow" && e.route === "dashboard")).toBe(
        true,
      )
      expect(events.some((e) => e._tag === "ScopeChanged" && e.action === "opened" && e.route === "dashboard")).toBe(
        true,
      )
      expect(events.some((e) => e._tag === "OptimisticUpdated" && e.phase === "apply")).toBe(true)
      expect(events.some((e) => e._tag === "OptimisticUpdated" && e.phase === "keep")).toBe(true)

      // Every single event must survive JSON Schema encode/decode.
      const codec = Schema.toCodecJson(Journal.RouterEvent)
      for (const event of events) {
        const roundtrip = Schema.decodeUnknownSync(codec)(JSON.parse(JSON.stringify(Schema.encodeSync(codec)(event))))
        expect(roundtrip).toEqual(event)
      }
    }),
  )

  it.effect("records elapsed Chaos waits by route and key even after the rules are cleared", () =>
    Effect.gen(function* () {
      const app = makeApp()
      const journal = yield* Journal.make()
      const chaos = yield* Inspector.makeChaos
      yield* runApp(app, journal, Inspector.noop, chaos, (router) =>
        Effect.gen(function* () {
          const key = yield* entryKey(app.DerivedQuery.definition, {})
          yield* chaos.setRule({ id: "by-route", target: "loader", match: "dashboard", delayMillis: 30 })
          yield* chaos.setRule({ id: "by-key", target: "loader", match: key, delayMillis: 20 })
          yield* chaos.setRule({ id: "disabled", target: "loader", match: "*", delayMillis: 80, enabled: false })
          const navigation = yield* Effect.forkScoped(router.navigate("/dashboard"))
          yield* Effect.sleep("15 millis")
          yield* chaos.clearRules
          yield* Fiber.join(navigation)
          yield* router.navigate("/login")
        }),
      )
      const events = (yield* journal.events).filter((e) => e._tag === "LoaderEnded")
      const delayed = events.find((e) => e.route === "dashboard")
      expect(delayed?.simulatedMillis).toBe(50)
      expect(delayed?.simulatedWaits).toEqual([
        { ruleId: "by-route", kind: "delay", millis: 30 },
        { ruleId: "by-key", kind: "delay", millis: 20 },
      ])
      expect(delayed?.millis).toBeGreaterThanOrEqual(60)
      expect(events.find((e) => e.route === "login")?.simulatedMillis).toBeUndefined()
      expect(Schema.decodeUnknownSync(Journal.RouterEvent)(delayed)).toEqual(delayed)
    }),
  )

  it.effect("Chaos Lab freezes a loader in flight, exposes live inspection snapshot, and releases on demand", () =>
    Effect.gen(function* () {
      const app = makeApp()
      const journal = yield* Journal.make()
      const chaos = yield* Inspector.makeChaos
      let handle: Inspector.RouterHandle | undefined
      const inspector: Inspector.RouterInspector = {
        enabled: true,
        inspection: Inspector.inspection,
        attach: (h) =>
          Effect.sync(() => {
            handle = h
          }),
        attachPainter: () => Effect.void,
      }

      yield* runApp(app, journal, inspector, chaos, (router) =>
        Effect.gen(function* () {
          // Freeze the dashboard loader
          yield* chaos.setRule({ id: "hold-dash", target: "loader", match: "dashboard", hold: true })
          const navFiber = yield* Effect.forkScoped(router.navigate("/dashboard"))
          yield* Effect.sleep("25 millis")

          // The loader must be held and visible in chaos.held & handle.inspect
          const held = yield* chaos.held
          expect(held).toHaveLength(1)
          expect(held[0]).toMatchObject({ target: "loader", route: "dashboard" })

          const snapDuringHold = yield* handle!.inspect!
          expect(snapDuringHold.held).toHaveLength(1)
          expect(snapDuringHold.rules).toHaveLength(1)
          // The held navigation shows in the snapshot before the screen takes it.
          expect(snapDuringHold.pending).toMatchObject({ href: "/dashboard" })
          expect(snapDuringHold.origin).toMatchObject({ href: "/dashboard", phase: "pending", error: null })

          // Release the held loader and let navigation commit
          const released = yield* chaos.release(held[0]!.id)
          expect(released).toBe(true)
          yield* Fiber.join(navFiber)
          const dashboard = (yield* journal.events).find((e) => e._tag === "LoaderEnded" && e.route === "dashboard")
          expect(dashboard?._tag === "LoaderEnded" && dashboard.simulatedMillis).toBeGreaterThan(0)
          expect(dashboard).toMatchObject({ simulatedWaits: [{ ruleId: "hold-dash", kind: "hold" }] })

          // Inspect cache graph & route branch after commit — AND verify full Schema JSON roundtrip!
          const snap = yield* handle!.inspect!
          const snapCodec = Schema.toCodecJson(Inspector.RouterInspectionSnapshot)
          const roundtripped = Schema.decodeUnknownSync(snapCodec)(
            JSON.parse(JSON.stringify(Schema.encodeSync(snapCodec)(snap))),
          )
          expect(roundtripped.href).toBe("/dashboard")
          expect(roundtripped.routes?.every((r) => typeof r.path === "string")).toBe(true)
          expect(snap.href).toBe("/dashboard")
          expect(snap.screen).toBe("Ready")
          expect(snap).toMatchObject({ pending: null, origin: null })
          expect(roundtripped.levels).toContainEqual(
            expect.objectContaining({
              routeId: "dashboard",
              guarded: true,
              scoped: true,
              serviceKeys: expect.arrayContaining(["test/Viewer"]),
            }),
          )
          const derivedEntry = snap.cache.find((c) => c.key.includes("Derived"))
          const baseEntry = snap.cache.find((c) => c.key.includes("Base"))
          expect(derivedEntry).toBeDefined()
          expect(baseEntry).toBeDefined()
          expect(derivedEntry!.builtFrom).toContain(baseEntry!.key)

          // Simulate invalidation cascade without mutating cache
          const impacted = yield* handle!.simulateInvalidate!([baseEntry!.key])
          expect(impacted).toContain(baseEntry!.key)
          expect(impacted).toContain(derivedEntry!.key)

          // State diff between initial seq and current seq
          const events = yield* journal.events
          const diffs = handle!.diffAt!(0, events.at(-1)!.seq)
          expect(diffs.some((d) => d.path === "screen.href" && d.after === "/dashboard")).toBe(true)
        }),
      )
    }),
  )

  it.effect("Chaos Lab fails an action and triggers optimistic takeBack visible in journal and overlays", () =>
    Effect.gen(function* () {
      const app = makeApp()
      const journal = yield* Journal.make()
      const chaos = yield* Inspector.makeChaos
      let handle: Inspector.RouterHandle | undefined
      const inspector: Inspector.RouterInspector = {
        enabled: true,
        inspection: Inspector.inspection,
        attach: (h) =>
          Effect.sync(() => {
            handle = h
          }),
        attachPainter: () => Effect.void,
      }

      yield* runApp(app, journal, inspector, chaos, (router) =>
        Effect.gen(function* () {
          yield* router.navigate("/dashboard")
          // Hold + fail the bump action so we can inspect the live optimistic overlay before rollback
          yield* chaos.setRule({
            id: "chaos-bump",
            target: "action",
            match: "bump",
            hold: true,
            fail: "injected-failure",
          })
          const submitFiber = yield* Effect.forkScoped(Effect.ignore(router.submit("/dashboard", form("bump"))))
          yield* Effect.sleep("10 millis")

          // Optimistic overlay should be live on screen (20 -> 120) while action is held
          const snap = yield* handle!.inspect!
          expect(snap.optimistic).toHaveLength(1)
          expect(snap.optimistic[0]).toMatchObject({ depth: 1, base: 20, shown: 120 })
          expect(snap.optimistic[0]!.key).toContain("Derived")
          expect(snap.held).toHaveLength(1)

          // Release -> ChaosError fails the action -> optimistic takeBack!
          yield* chaos.releaseAll
          yield* Fiber.join(submitFiber)

          const after = yield* handle!.inspect!
          expect(after.optimistic).toHaveLength(0)
        }),
      )

      const events = yield* journal.events
      expect(events.some((e) => e._tag === "OptimisticUpdated" && e.phase === "apply")).toBe(true)
      expect(events.some((e) => e._tag === "OptimisticUpdated" && e.phase === "takeBack")).toBe(true)
    }),
  )

  it("generates deterministic Vitest regression test code and computes Replay outline diffs", () => {
    const navigation = NavigationId.make(1)
    const key = Store.DataKey.make("counter")
    const recording: Replay.Recording = {
      start: "/counter",
      events: [
        { _tag: "NavigationStarted", seq: 1, at: 100, navigation, href: "/counter", kind: "push", by: "user" },
        { _tag: "LoaderStarted", seq: 2, at: 101, route: "counter", key },
        {
          _tag: "LoaderEnded",
          seq: 3,
          at: 121,
          route: "counter",
          key,
          outcome: "success",
          millis: 20,
          data: { count: 1 },
        },
        { _tag: "NavigationEnded", seq: 4, at: 122, navigation, outcome: "committed", screen: "Ready" },
      ],
    }

    // A new project exports `app` from src/app.ts, and its tests live in test/.
    const starter = Replay.toVitest(recording)
    expect(starter).toContain(`import * as application from "../src/app"`)
    expect(starter).toContain("Router.make({ routes: app.tree, hydrate })")
    const code = Replay.toVitest(recording, { appImport: "./routes", appExport: "appTree", routes: "appTree" })
    expect(code).toContain(`import * as application from "./routes"`)
    expect(code).toContain("Router.make({ routes: appTree, hydrate })")
    expect(code).toContain("Replay.drive(recording")
    expect(code).toContain("Replay.answers(recording)")
    expect(code).toContain("TestClock.layer()")
    expect(code).toContain(`"start": "/counter"`)

    const before = Replay.outline(recording.events)
    const after = [...before.slice(0, 2), "loader counter counter failure", "navigation ended failed Failed"]
    const diff = Replay.diffOutlines(before, after)
    expect(Replay.hasOutlineChanges(diff)).toBe(true)
    const formatted = Replay.formatOutlineDiff(diff)
    expect(formatted).toContain("- loader counter counter success")
    expect(formatted).toContain("+ loader counter counter failure")
  })
})
