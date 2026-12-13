import { NavigationId, ScreenId } from "@adeptus/core"
import type { Journal } from "@adeptus/core"
import { collapseSpans } from "../src/Trace"
import * as Rows from "../src/Rows"
import { describe, expect, it } from "vitest"
import { traceBranches } from "../src/TraceBranches"
import { renderStats } from "../src/RenderStats"
import type { TimelineEntry } from "../src/Store"
import { buildGroups, journalEvents, visibleGroups } from "../src/TimelineGroups"
import { rulerTicks, spanPosition, timelineTiming } from "../src/TimelineTiming"

const entry = (raw: Journal.RouterEvent): TimelineEntry => ({
  raw, at: raw.at, seq: String(raw.seq), row: Rows.rowOf(raw, { navigation: () => undefined }),
  boundary: raw._tag === "NavigationStarted",
  groupHeader: raw._tag === "NavigationStarted" ? { verb: "PUSH", href: raw.href, navId: raw.navigation } : undefined,
})
const first = NavigationId.make(1)
const second = NavigationId.make(2)
const draw = {
  _tag: "RenderPhaseRecorded", seq: 0, at: 120, phase: "dom-patch", label: "weather-city", plan: "update",
  screenId: ScreenId.make(1), navigation: first, millis: 10, patches: 251, mutations: 0,
} as const

describe("Timeline", () => {
  it("keeps preparation before the initial client header off the server timeline", () => {
    const start = entry({ _tag: "NavigationStarted", navigation: first, seq: 1, at: 100, by: "initial", kind: "reload", href: "/" })
    const groups = buildGroups([
      entry({ _tag: "NavigationStarted", navigation: first, seq: 1, at: 1, by: "initial", kind: "reload", href: "/", origin: "server" }),
      entry({ _tag: "NavigationEnded", navigation: first, seq: 2, at: 50, outcome: "committed", origin: "server" }),
      entry({ _tag: "RouterPhaseRecorded", seq: 0, navigation: first, phase: "session-queue", at: 80, millis: 2 }),
      { ...start, groupHeader: { verb: "INITIAL", href: "/", navId: first } },
      entry({ _tag: "NavigationEnded", navigation: first, seq: 2, at: 110, outcome: "committed" }),
    ])
    expect(groups.map((g) => g.items.length)).toEqual([2, 3])
    expect(groups[1]).toMatchObject({ startAt: 80, endAt: 110, verb: "INITIAL" })
    expect(timelineTiming(journalEvents(groups[1].items)).elapsed).toBe(10)
  })

  it("uses the precise axis for short and late spans, including a zero-duration group", () => {
    expect(spanPosition(998, 1, 1000)).toEqual({ left: 99.8, width: 0.1 })
    expect(spanPosition(1000, 0, 1000)).toEqual({ left: 100, width: 0 })
    expect(spanPosition(0, 0, 0)).toEqual({ left: 0, width: 0 })
    expect(rulerTicks(4).map((t) => t.ms)).toEqual([0, 2, 4])
  })

  it("clips concurrent work to post-commit wall time and excludes idle intervals", () => {
    const timing = timelineTiming([
      { _tag: "RouterPhaseRecorded", seq: 0, at: 80, phase: "session-queue", navigation: first, millis: 0 },
      { _tag: "NavigationStarted", seq: 1, at: 100, navigation: first, kind: "push", href: "/", by: "initial" },
      { _tag: "NavigationEnded", seq: 2, at: 110, navigation: first, outcome: "committed" },
      { ...draw, plan: "adopt", at: 120, millis: 12 },
      { _tag: "ResourceReadRecorded", seq: 0, at: 125, navigation: first, route: "city", query: "weather/air", resource: "air", source: "stream", millis: 8, outcome: "success" },
      { ...draw, at: 10_000, millis: 2 },
    ])
    expect(timing.elapsed).toBe(10)
    expect(timing.afterCommitMs).toBe(17)
    expect(timing.milestones.map((m) => [m.kind, m.atMs])).toEqual([["start", 20], ["commit", 30], ["adoption", 40]])
  })

  it("filters router phases, resources and scopes by kind and metadata", () => {
    const groups = buildGroups([
      entry({ _tag: "NavigationStarted", seq: 1, at: 100, navigation: first, kind: "push", href: "/", by: "user" }),
      entry({ _tag: "RouterPhaseRecorded", seq: 0, at: 105, phase: "views-prepare", navigation: first, label: "layouts", millis: 3, fiberId: 15 }),
      entry({ _tag: "ScopeChanged", seq: 2, at: 108, route: "city", action: "opened" }),
      ...(["network", "cache", "stale-cache", "history", "shared", "storage", "stream", "ssr"] as const).map((source) => entry({
        _tag: "ResourceReadRecorded", seq: 0, at: 110, navigation: first, route: "city", resource: "air",
        query: "weather/air", source, outcome: "success", millis: 1, fiberId: 19,
      })),
    ])
    expect(visibleGroups(groups, new Set(["router"]), "fiber #15")[0].visible).toHaveLength(1)
    expect(visibleGroups(groups, new Set(["router"]), "layouts")[0].visible).toHaveLength(1)
    expect(visibleGroups(groups, new Set(["scope"]), "opened")[0].visible).toHaveLength(1)
    expect(visibleGroups(groups, new Set(["load"]), "weather/air")[0].visible).toHaveLength(1)
    expect(visibleGroups(groups, new Set(["cache"]), "resource")[0].visible).toHaveLength(5)
    expect(visibleGroups(groups, new Set(["hydration"]), "fiber 19")[0].visible).toHaveLength(2)
  })

  it("keeps groups, times and outcomes when filters hide the navigation headers", () => {
    const groups = buildGroups([
      entry({ _tag: "NavigationStarted", seq: 1, at: 100, navigation: first, kind: "push", href: "/one", by: "user" }),
      entry({ _tag: "NavigationStarted", seq: 2, at: 106, navigation: second, kind: "push", href: "/two", by: "user" }),
      entry({ _tag: "NavigationEnded", seq: 3, at: 107, navigation: first, outcome: "superseded" }),
      entry(draw),
      entry({ ...draw, at: 140, navigation: second }),
      entry({ _tag: "NavigationEnded", seq: 4, at: 150, navigation: second, outcome: "committed" }),
    ])
    const dom = visibleGroups(groups, new Set(["dom"]), "weather-city")
    expect(dom.map((group) => group.id)).toEqual(groups.map((group) => group.id))
    expect(dom[0]).toMatchObject({ href: "/one", startAt: 100, endAt: 120, outcomeLabel: "superseded" })
    expect(dom[1]).toMatchObject({ href: "/two", startAt: 106, endAt: 150, outcomeLabel: "committed" })
    expect(journalEvents(dom[0].visible)).toEqual([draw])
    expect(visibleGroups(groups, new Set(["dom"]), "/two").map((g) => g.id)).toEqual([groups[1].id])
  })

  it("charges overlapping time once and separates outlet draws, patches and mutations", () => {
    const stats = renderStats([
      { ...draw, plan: "watch", at: 100, millis: 0, patches: 0 },
      draw,
      { _tag: "RenderPhaseRecorded", phase: "view-transition", label: "outlet", at: 130, millis: 30, seq: 2 },
      { ...draw, at: 141, millis: 5, mutations: 4 },
    ])
    expect(stats).toMatchObject({ draws: 3, patches: 502, mutations: 4, totalMs: 35 })
    expect(stats.totals.get("dom-patch")).toBe(15)
    expect(stats.totals.get("view-transition")).toBe(20)
  })

  it("retains submillisecond work and distinguishes absent counters from zero", () => {
    const legacy = { _tag: "RenderPhaseRecorded", phase: "dom-patch", seq: 0, label: "old", millis: 0.2, at: 133 } as const
    const stats = renderStats([draw, legacy])
    expect(stats.totalMs).toBeCloseTo(10.2)
    expect(stats.draws).toBe(2)
    expect(stats.patches).toBeUndefined()
    expect(stats.mutations).toBeUndefined()
  })
})

it("keeps synthetic draws distinct and never folds across a filtered commit", () => {
  const items = [
    entry({ ...draw, at: 101, millis: 1 }),
    entry({ _tag: "NavigationEnded", seq: 2, at: 110, navigation: first, outcome: "committed" }),
    entry({ ...draw, at: 121 }),
    entry({ ...draw, at: 140 }),
  ]
  const trace = collapseSpans(journalEvents(items))
  const all = traceBranches("nav", trace.spans, items)
  const filtered = traceBranches("nav", trace.spans, items.filter(e => e.row.kind === "dom"))
  expect(filtered.map(b => b.key)).toEqual(all.filter(b => b.hasHeader).map(b => b.key))
  expect(filtered.map(b => b.rows.length)).toEqual([1, 2])
  expect(filtered.map(b => b.rows.map(r => r.entry.at))).toEqual([[101], [121, 140]])
  expect(filtered.flatMap(b => b.rows.map(r => r.span.startMs))).toEqual([0, 10, 29])
})
