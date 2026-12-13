// Tests for the upgraded devtools architecture: enriched journal events, Chaos &
// Concurrency Lab, deep inspection snapshots (cache graph, optimistic overlays, scopes),
// Vitest regression codegen, and replay outline diff.
import { Context, Effect, Fiber, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Inspector, Journal, Query, Replay, Route, Router } from "../src"
import { Navigation } from "../src/advanced"
import type { RouterService, RoutesOfTree } from "../src"
import { storeLayer } from "./support/defaults"
import { headless } from "./support/headless"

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
    guards: [
      Route.guard(({ url }) =>
        url.searchParams.get("deny") === "1"
          ? Route.redirect("/login")
          : Effect.succeed(Context.make(Viewer, { name: "Ada" }))),
    ],
    load: () => Route.query(DerivedQuery, {}),
    actions: ({ action }) => ({
      bump: action({
        optimistic: ({ data }) => data + 100,
        run: () =>
          Effect.gen(function*() {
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
  const program = Effect.gen(function*() {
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
    Layer.provideMerge(TestClock.layer()),
    Layer.provideMerge(app.layers),
    Layer.merge(Layer.succeed(Journal.RouterJournal, journal)),
    Layer.merge(Layer.succeed(Inspector.RouterInspector, inspector)),
    Layer.merge(Layer.succeed(Inspector.RouterChaos, chaos)),
  )
  return Effect.runPromise(Effect.scoped(Effect.provide(program, services)))
}

describe("devtools architecture suite", () => {
  it("emits CacheHit, GuardEvaluated, ScopeChanged, and OptimisticUpdated with full Schema roundtrip", async () => {
    const app = makeApp()
    const journal = Effect.runSync(Journal.make())
    await runApp(app, journal, Inspector.noop, Inspector.noopChaos, (router) =>
      Effect.gen(function*() {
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
      }))

    const events = Effect.runSync(journal.events)
    const tags = new Set(events.map((e) => e._tag))
    expect(tags.has("GuardEvaluated")).toBe(true)
    expect(tags.has("ScopeChanged")).toBe(true)
    expect(tags.has("CacheHit")).toBe(true)
    expect(tags.has("OptimisticUpdated")).toBe(true)

    expect(events.some((e) => e._tag === "GuardEvaluated" && e.outcome === "redirect" && e.target === "/login")).toBe(true)
    expect(events.some((e) => e._tag === "GuardEvaluated" && e.outcome === "allow" && e.route === "dashboard")).toBe(true)
    expect(events.some((e) => e._tag === "ScopeChanged" && e.action === "opened" && e.route === "dashboard")).toBe(true)
    expect(events.some((e) => e._tag === "OptimisticUpdated" && e.phase === "apply")).toBe(true)
    expect(events.some((e) => e._tag === "OptimisticUpdated" && e.phase === "keep")).toBe(true)

    // Every single event must survive JSON Schema encode/decode.
    const codec = Schema.toCodecJson(Journal.RouterEvent)
    for (const event of events) {
      const roundtrip = Schema.decodeUnknownSync(codec)(JSON.parse(JSON.stringify(Schema.encodeSync(codec)(event))))
      expect(roundtrip).toEqual(event)
    }
  })

  it("records elapsed Chaos waits by route and key even after the rules are cleared", async () => {
    const app = makeApp()
    const journal = Effect.runSync(Journal.make())
    const chaos = Effect.runSync(Inspector.makeChaos)
    await runApp(app, journal, Inspector.noop, chaos, (router) =>
      Effect.gen(function*() {
        const key = yield* Query.entryKey(app.DerivedQuery.definition, {})
        yield* chaos.setRule({ id: "by-route", target: "loader", match: "dashboard", delayMillis: 30 })
        yield* chaos.setRule({ id: "by-key", target: "loader", match: key, delayMillis: 20 })
        yield* chaos.setRule({ id: "disabled", target: "loader", match: "*", delayMillis: 80, enabled: false })
        const navigation = yield* Effect.forkScoped(router.navigate("/dashboard"))
        yield* Effect.sleep("15 millis")
        yield* chaos.clearRules
        yield* Fiber.join(navigation)
        yield* router.navigate("/login")
      }))
    const events = Effect.runSync(journal.events).filter((e) => e._tag === "LoaderEnded")
    const delayed = events.find((e) => e.route === "dashboard")
    expect(delayed?.simulatedMillis).toBe(50)
    expect(delayed?.simulatedWaits).toEqual([
      { ruleId: "by-route", kind: "delay", millis: 30 },
      { ruleId: "by-key", kind: "delay", millis: 20 },
    ])
    expect(delayed?.millis).toBeGreaterThanOrEqual(60)
    expect(events.find((e) => e.route === "login")?.simulatedMillis).toBeUndefined()
    expect(Schema.decodeUnknownSync(Journal.RouterEvent)(delayed)).toEqual(delayed)
  })

  it("shows measured patch work and submillisecond durations in the trace", () => {
    const event = Schema.decodeUnknownSync(Journal.RouterEvent)({
      _tag: "RenderPhaseRecorded", phase: "dom-patch", seq: 0, at: 121,
      label: "dashboard", plan: "update", screenId: 1, navigation: 2, patches: 251, mutations: 0, millis: 0.3,
    })
    const trace = Inspector.collapseSpans([event, event])
    expect(trace.spans[0]?.chips.map((chip) => chip.text)).toEqual(["dom-patch", "update", "251 elements visited", "0 mutation records"])
    expect(trace.spans[0]?.barLabel).toBe("0.3ms")
    expect(trace.spans[0]?.id).not.toBe(trace.spans[1]?.id)
  })

  it("Chaos Lab freezes a loader in flight, exposes live inspection snapshot, and releases on demand", async () => {
    const app = makeApp()
    const journal = Effect.runSync(Journal.make())
    const chaos = Effect.runSync(Inspector.makeChaos)
    let handle: Inspector.RouterHandle | undefined
    const inspector: Inspector.RouterInspector = {
      enabled: true,
      attach: (h) => Effect.sync(() => { handle = h }),
      attachPainter: () => Effect.void,
    }

    await runApp(app, journal, inspector, chaos, (router) =>
      Effect.gen(function*() {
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
        const roundtripped = Schema.decodeUnknownSync(snapCodec)(JSON.parse(JSON.stringify(Schema.encodeSync(snapCodec)(snap))))
        expect(roundtripped.href).toBe("/dashboard")
        expect(roundtripped.routes?.every((r) => typeof r.path === "string")).toBe(true)
        expect(snap.href).toBe("/dashboard")
        expect(snap.screen).toBe("Ready")
        expect(snap.levels.some((l) => l.routeId === "dashboard" && l.guarded && l.serviceKeys.includes("test/Viewer"))).toBe(true)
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
      }))
  })

  it("Chaos Lab fails an action and triggers optimistic takeBack visible in journal and overlays", async () => {
    const app = makeApp()
    const journal = Effect.runSync(Journal.make())
    const chaos = Effect.runSync(Inspector.makeChaos)
    let handle: Inspector.RouterHandle | undefined
    const inspector: Inspector.RouterInspector = {
      enabled: true,
      attach: (h) => Effect.sync(() => { handle = h }),
      attachPainter: () => Effect.void,
    }

    await runApp(app, journal, inspector, chaos, (router) =>
      Effect.gen(function*() {
        yield* router.navigate("/dashboard")
        // Hold + fail the bump action so we can inspect the live optimistic overlay before rollback
        yield* chaos.setRule({ id: "chaos-bump", target: "action", match: "bump", hold: true, fail: "injected-failure" })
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
      }))

    const events = Effect.runSync(journal.events)
    expect(events.some((e) => e._tag === "OptimisticUpdated" && e.phase === "apply")).toBe(true)
    expect(events.some((e) => e._tag === "OptimisticUpdated" && e.phase === "takeBack")).toBe(true)
  })

  it("generates deterministic Vitest regression test code and computes Replay outline diffs", () => {
    const recording: Replay.Recording = {
      start: "/counter",
      events: [
        { _tag: "NavigationStarted", seq: 1, at: 100, navigation: 1 as never, href: "/counter", kind: "push", by: "user" },
        { _tag: "LoaderStarted", seq: 2, at: 101, route: "counter" as never, key: "counter" },
        { _tag: "LoaderEnded", seq: 3, at: 121, route: "counter" as never, key: "counter", outcome: "success", millis: 20, data: { count: 1 } },
        { _tag: "NavigationEnded", seq: 4, at: 122, navigation: 1 as never, outcome: "committed", screen: "Ready" },
      ],
    }

    const code = Replay.toVitest(recording, { routesImport: "./routes", routesExport: "appTree" })
    expect(code).toContain(`import { appTree } from "./routes"`)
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

  it("diagnoses bottlenecks, post-commit skeleton loads, and builds a real measured SSR -> Client waterfall", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      { _tag: "NavigationStarted", seq: 1, at: 1000, navigation: 1 as never, href: "/projects/42", kind: "push", by: "initial", origin: "server" },
      { _tag: "LoaderEnded", seq: 2, at: 1956, route: "project-layout" as never, key: "ProjectById:42", outcome: "success", millis: 956, origin: "server" },
      { _tag: "NavigationEnded", seq: 3, at: 1960, navigation: 1 as never, outcome: "committed", screen: "Ready", origin: "server" },
      { _tag: "HydrationDecided", seq: 0, at: 1970, render: "r1", href: "/projects/42", adopted: true, reason: "adopted", entries: 1, pending: 2, origin: "client" },
      { _tag: "NavigationStarted", seq: 4, at: 1971, navigation: 2 as never, href: "/projects/42", kind: "reload", by: "initial", origin: "client" },
      { _tag: "CacheHit", seq: 5, at: 1972, route: "project-layout" as never, key: "ProjectById:42", stale: true, origin: "client" },
      { _tag: "NavigationEnded", seq: 6, at: 1974, navigation: 2 as never, outcome: "committed", screen: "Ready", origin: "client" },
      { _tag: "LoaderEnded", seq: 7, at: 2154, route: "members" as never, key: "MembersOf:42", outcome: "success", millis: 180, origin: "client" },
    ]

    const ssrDiag = Inspector.diagnoseNavigation(events.slice(0, 3))
    expect(ssrDiag.commitMillis).toBe(960)
    expect(ssrDiag.blockingLoadCount).toBe(1)
    expect(ssrDiag.findings.some((f) => f.title.includes("Bottleneck: project-layout (956ms"))).toBe(true)

    const clientDiag = Inspector.diagnoseNavigation(events.slice(4))
    expect(clientDiag.postCommitLoadCount).toBe(1)
    expect(clientDiag.findings.some((f) => f.title.includes("1 post-commit load (180ms)"))).toBe(true)
    expect(clientDiag.findings.some((f) => f.title.includes("1 stale hit"))).toBe(true)

    const wf = Inspector.buildSsrWaterfall(events)
    expect(wf.serverMs).toBe(960)
    expect(wf.clientMs).toBeGreaterThanOrEqual(180)
    expect(wf.spans.some((s) => s.lane === "server" && s.label === "project-layout" && s.durationMs === 956)).toBe(true)
    expect(wf.spans.some((s) => s.lane === "hydration" && s.label === "Adopted")).toBe(true)
    expect(wf.spans.some((s) => s.lane === "client" && s.label === "members" && s.durationMs === 180)).toBe(true)
  })

  it("collapses raw SUBMIT events into merged spans, readable key chips, rounded ruler ticks, and critical path", () => {
    const key = `query:demo/ProjectById:{"id":"e5696d41-50d9-4ee1-8dfe-44c16eca044d"}`
    const events: ReadonlyArray<Journal.RouterEvent> = [
      { _tag: "ActionRun", seq: 5, at: 1000, run: 1 as never, route: "project-edit" as never, intent: "rename", href: "/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/editar", status: "pending" },
      { _tag: "OptimisticUpdated", seq: 6, at: 1001, run: 1 as never, key, phase: "apply", depth: 1, epoch: 0 },
      { _tag: "OptimisticUpdated", seq: 7, at: 1728, run: 1 as never, key, phase: "keep", depth: 1, epoch: 0 },
      { _tag: "KeysExpired", seq: 8, at: 1731, cause: "explicit", keys: [key, "tag:projects"] },
      { _tag: "ActionRun", seq: 9, at: 1729, run: 1 as never, route: "project-edit" as never, intent: "rename", href: "/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/editar", status: "done" },
      { _tag: "LoaderStarted", seq: 10, at: 1732, route: "project-edit" as never, key },
      { _tag: "LoaderEnded", seq: 11, at: 2691, route: "project-edit" as never, key, outcome: "success", millis: 959 },
    ]

    const trace = Inspector.collapseSpans(events)
    // 7 raw events collapse into 4 spans: rename (bar), ProjectById optimistic (bar), invalidated (diamond), project-edit loader (bar)
    expect(trace.spans).toHaveLength(4)
    expect(trace.spans[0]).toMatchObject({ label: "rename", shape: "bar", durationMs: 729 })
    expect(trace.spans[1]).toMatchObject({ label: "ProjectById", shape: "bar", barLabel: "apply → keep", indented: true })
    expect(trace.spans[2]).toMatchObject({ label: "ProjectById", shape: "diamond" })
    expect(trace.spans[3]).toMatchObject({ label: "project-edit", shape: "bar", durationMs: 959, isBottleneck: true })
    expect(trace.criticalPath.map((c) => c.label)).toEqual(["rename", "project-edit"])
    expect(trace.bottleneck).toMatchObject({ label: "project-edit", millis: 959, pct: 57 })

    const ticks = Inspector.computeRulerTicks(trace.totalMs)
    expect(ticks.map((t) => t.label)).toEqual(["0", "500ms", "1s", "1.5s"])

    const readable = Inspector.parseReadableKey(key)
    expect(readable.name).toBe("ProjectById")
    expect(readable.chips).toEqual(["id e569…044d"])

    const segs = Inspector.formatHrefSegments("/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/editar")
    expect(segs.some((s) => s.isId && s.text === "e5696d41…044d")).toBe(true)
  })
})
