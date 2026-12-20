import { expect, it } from "vitest"
import { Journal, NavigationId, RouteId, RunId } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import { Schema } from "effect"
import * as Trace from "../src/Trace"
import * as Diagnostics from "../src/Diagnostics"

const navigation = NavigationId.make(1)
const epoch = 1_797_081_585_040
const start = {
  _tag: "NavigationStarted",
  kind: "reload",
  navigation,
  by: "initial",
  href: "/",
  seq: 1,
  at: epoch,
} as const
const end = {
  _tag: "NavigationEnded",
  navigation,
  outcome: "committed",
  seq: 2,
  at: epoch + 24,
} as const
const decision = {
  _tag: "HydrationDecided",
  adopted: true,
  render: "first",
  href: "/",
  reason: "match",
  entries: 3,
  pending: 2,
  seq: 3,
  at: epoch + 27,
} as const

it("shows a shared load separately from a hit on retained data", () => {
  const event = Journal.LoadJoined.make({
    route: RouteId.make("reports"),
    key: Store.DataKey.make("query:reports:{}"),
    seq: 1,
    at: epoch,
  })
  const { spans } = Trace.collapseSpans([event])
  expect(spans[0]?.chips.map((chip) => chip.text)).toContain("joined in flight")
})

it("unions concurrent waits through adoption, ignoring user idle time, server spans and display rounding", () => {
  const wait = { _tag: "RouterPhaseRecorded", phase: "views-queue", seq: 0, navigation } as const
  const events: Array<Journal.RouterEvent> = [
    start,
    { ...wait, at: epoch + 15, millis: 9.7, fiberId: 4 },
    { ...wait, at: epoch + 20, millis: 8, fiberId: 5 },
    { ...wait, at: epoch + 24, millis: 24, origin: "server" },
    end,
    decision,
    {
      _tag: "RenderPhaseRecorded",
      seq: 0,
      phase: "dom-patch",
      label: "city",
      plan: "adopt",
      at: epoch + 32,
      millis: 4,
    },
    { ...start, by: "user", kind: "push", at: epoch + 1000, seq: 4 },
    { ...end, at: epoch + 1004, seq: 5 },
  ]
  expect(Trace.collapseSpans(events).gaps).toEqual([
    { startMs: 0, durationMs: 5.3 },
    { startMs: 20, durationMs: 8 },
    { startMs: 1000, durationMs: 4 },
  ])
})

it("uses the measured width for fast navigations and only marks an actual commit", () => {
  const { commitAtMs, totalMs, gaps, spans } = Trace.collapseSpans([
    { ...start, by: "user" },
    {
      _tag: "LoaderEnded",
      route: RouteId.make("city"),
      key: Store.DataKey.make("city"),
      outcome: "success",
      seq: 2,
      at: epoch + 2,
      millis: 0,
    },
    { ...end, at: epoch + 4 },
    { ...decision, at: epoch + 5 },
  ])
  expect(spans[0]).toMatchObject({ durationMs: 0, shape: "diamond" })
  expect(totalMs).toBe(5)
  expect(commitAtMs).toBe(4)
  expect(Trace.rulerTicks(totalMs).at(-1)).toMatchObject({ ms: 5, pct: 100 })
  expect(gaps).toEqual([{ startMs: 0, durationMs: 4 }])
  expect(Trace.collapseSpans([start, { ...end, outcome: "superseded" }]).commitAtMs).toBeUndefined()
})

it("shows measured patch work and submillisecond durations in the trace", () => {
  const event = Schema.decodeUnknownSync(Journal.RouterEvent)({
    _tag: "RenderPhaseRecorded",
    phase: "dom-patch",
    seq: 0,
    at: 121,
    label: "dashboard",
    plan: "update",
    screenId: 1,
    navigation: 2,
    patches: 251,
    mutations: 0,
    millis: 0.3,
  })
  const trace = Trace.collapseSpans([event, event])
  expect(trace.spans[0]?.chips.map((chip) => chip.text)).toEqual([
    "dom-patch",
    "update",
    "251 elements visited",
    "0 mutation records",
  ])
  expect(trace.spans[0]?.barLabel).toBe("0.3ms")
  expect(trace.spans[0]?.id).not.toBe(trace.spans[1]?.id)
})

it("diagnoses bottlenecks and builds the server, hydration and client lanes", () => {
  const projectKey = Store.DataKey.make("ProjectById:42")
  const events: ReadonlyArray<Journal.RouterEvent> = [
    {
      _tag: "NavigationStarted",
      seq: 1,
      at: 1000,
      navigation: NavigationId.make(1),
      href: "/projects/42",
      kind: "push",
      by: "initial",
      origin: "server",
    },
    {
      _tag: "LoaderEnded",
      seq: 2,
      at: 1956,
      route: "project-layout",
      key: projectKey,
      outcome: "success",
      millis: 956,
      origin: "server",
    },
    {
      _tag: "NavigationEnded",
      seq: 3,
      at: 1960,
      navigation: NavigationId.make(1),
      outcome: "committed",
      screen: "Ready",
      origin: "server",
    },
    {
      _tag: "HydrationDecided",
      seq: 0,
      at: 1970,
      render: "r1",
      href: "/projects/42",
      adopted: true,
      reason: "adopted",
      entries: 1,
      pending: 2,
      origin: "client",
    },
    {
      _tag: "NavigationStarted",
      seq: 4,
      at: 1971,
      navigation: NavigationId.make(2),
      href: "/projects/42",
      kind: "reload",
      by: "initial",
      origin: "client",
    },
    { _tag: "CacheHit", seq: 5, at: 1972, route: "project-layout", key: projectKey, stale: true, origin: "client" },
    {
      _tag: "NavigationEnded",
      seq: 6,
      at: 1974,
      navigation: NavigationId.make(2),
      outcome: "committed",
      screen: "Ready",
      origin: "client",
    },
    {
      _tag: "LoaderEnded",
      seq: 7,
      at: 2154,
      route: "members",
      key: Store.DataKey.make("MembersOf:42"),
      outcome: "success",
      millis: 180,
      origin: "client",
    },
  ]

  const ssrDiag = Diagnostics.diagnoseNavigation(events.slice(0, 3))
  expect(ssrDiag.commitMillis).toBe(960)
  expect(ssrDiag.blockingLoadCount).toBe(1)
  expect(ssrDiag.findings.some((f) => f.title.includes("Bottleneck: project-layout (956ms"))).toBe(true)

  const clientDiag = Diagnostics.diagnoseNavigation(events.slice(4))
  expect(clientDiag.postCommitLoadCount).toBe(1)
  expect(clientDiag.findings.some((f) => f.title.includes("1 post-commit load (180ms)"))).toBe(true)
  expect(clientDiag.findings.some((f) => f.title.includes("1 stale hit"))).toBe(true)

  const wf = Diagnostics.buildSsrWaterfall(events)
  expect(wf.serverMs).toBe(960)
  expect(wf.clientMs).toBeGreaterThanOrEqual(180)
  expect(wf.spans.some((s) => s.lane === "server" && s.label === "project-layout" && s.durationMs === 956)).toBe(true)
  expect(wf.spans.some((s) => s.lane === "hydration" && s.label === "Adopted")).toBe(true)
  expect(wf.spans.some((s) => s.lane === "client" && s.label === "members" && s.durationMs === 180)).toBe(true)
})

it("collapses raw SUBMIT events into merged spans, readable key chips, rounded ruler ticks, and critical path", () => {
  const key = Store.DataKey.make(`query:demo/ProjectById:{"id":"e5696d41-50d9-4ee1-8dfe-44c16eca044d"}`)
  const events: ReadonlyArray<Journal.RouterEvent> = [
    {
      _tag: "ActionRun",
      seq: 5,
      at: 1000,
      run: RunId.make(1),
      route: "project-edit",
      intent: "rename",
      href: "/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/edit",
      status: "pending",
    },
    { _tag: "OptimisticUpdated", seq: 6, at: 1001, run: RunId.make(1), key, phase: "apply", depth: 1, epoch: 0 },
    { _tag: "OptimisticUpdated", seq: 7, at: 1728, run: RunId.make(1), key, phase: "keep", depth: 1, epoch: 0 },
    { _tag: "KeysExpired", seq: 8, at: 1731, cause: "explicit", keys: [key, "tag:projects"] },
    {
      _tag: "ActionRun",
      seq: 9,
      at: 1729,
      run: RunId.make(1),
      route: "project-edit",
      intent: "rename",
      href: "/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/edit",
      status: "done",
    },
    { _tag: "LoaderStarted", seq: 10, at: 1732, route: "project-edit", key },
    { _tag: "LoaderEnded", seq: 11, at: 2691, route: "project-edit", key, outcome: "success", millis: 959 },
  ]

  const trace = Trace.collapseSpans(events)
  // 7 raw events collapse into 4 spans: rename (bar), ProjectById optimistic (bar), invalidated (diamond), project-edit loader (bar)
  expect(trace.spans).toHaveLength(4)
  expect(trace.spans[0]).toMatchObject({ label: "rename", shape: "bar", durationMs: 729 })
  expect(trace.spans[1]).toMatchObject({ label: "ProjectById", shape: "bar", barLabel: "apply → keep", indented: true })
  expect(trace.spans[2]).toMatchObject({ label: "ProjectById", shape: "diamond" })
  expect(trace.spans[3]).toMatchObject({ label: "project-edit", shape: "bar", durationMs: 959, isBottleneck: true })
  expect(trace.criticalPath.map((c) => c.label)).toEqual(["rename", "project-edit"])
  expect(trace.bottleneck).toMatchObject({ label: "project-edit", millis: 959, pct: 57 })

  const ticks = Trace.rulerTicks(trace.totalMs)
  expect(ticks.map((t) => t.label)).toEqual(["0", "500ms", "1s", "1.5s"])

  const readable = Trace.parseReadableKey(key)
  expect(readable.name).toBe("ProjectById")
  expect(readable.chips).toEqual(["id e569…044d"])

  const segs = Trace.formatHrefSegments("/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/edit")
  expect(segs.some((s) => s.isId && s.text === "e5696d41…044d")).toBe(true)
})

it("projects a settled stream, a module, a decode and a route scope from the public journal", () => {
  const events: ReadonlyArray<Journal.RouterEvent> = [
    {
      _tag: "LateEntrySettled",
      seq: 1,
      at: 25,
      key: Store.DataKey.make('query:diag/StreamItem:{"id":"1"}'),
      query: "diag/StreamItem",
      outcome: "arrived",
      millis: 25,
    },
    { _tag: "ModuleLoaded", seq: 2, at: 65, route: "lazy-page", millis: 40 },
    { _tag: "RenderPhaseRecorded", seq: 0, at: 66, phase: "decode", label: "city", millis: 1 },
    {
      _tag: "ScopeChanged",
      seq: 4,
      at: 81,
      route: "scoped-layout",
      action: "opened",
      millis: 15,
      services: ["diag/ProvidedSvc"],
    },
  ]
  const [stream, mod, decode, scope] = Trace.collapseSpans(events).spans
  expect(stream).toMatchObject({ shape: "bar", durationMs: 25 })
  expect(stream.chips).toContainEqual({ text: "stream" })
  expect(mod).toMatchObject({ route: "lazy-page", shape: "bar", durationMs: 40 })
  expect(mod.chips).toContainEqual({ text: "module" })
  expect(decode.chips).toContainEqual({ text: "decode" })
  expect(scope).toMatchObject({ route: "scoped-layout", durationMs: 15 })
  expect(scope.chips).toContainEqual({ text: "ProvidedSvc" })
})

it("keeps display formatting independent of the raw keys and URL query", () => {
  const key = Store.DataKey.make('query:app/Tenant:Reports:{"id":"e5696d41-50d9-4ee1-8dfe-44c16eca044d","active":true}')
  const event = Journal.CacheHit.make({ route: "reports", seq: 2, at: 66, key, stale: false })
  expect(Trace.parseReadableKey(key)).toEqual({ name: "Tenant:Reports", chips: ["id e569…044d", "active true"] })
  expect(Trace.parseReadableKey("query:app/Reports:17")).toEqual({ name: "Reports", chips: [] })
  expect(
    Trace.formatHrefSegments("/reports?next=/map?q=1")
      .map((part) => part.text)
      .join(""),
  ).toBe("/reports?next=/map?q=1")
  const { spans } = Trace.collapseSpans([event])
  expect(spans[0].raw[0]).toBe(event)
  expect(spans[0].key).toBe(key)
})
