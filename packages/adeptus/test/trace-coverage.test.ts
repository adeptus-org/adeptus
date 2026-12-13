import { expect, it } from "vitest"
import { Inspector, NavigationId, RouteId } from "../src"
import type { RouterEvent } from "../src/core/journal/Event"

const navigation = NavigationId.make(1)
const epoch = 1_797_081_585_040
const start = {
  _tag: "NavigationStarted", kind: "reload", navigation, by: "initial", href: "/", seq: 1, at: epoch,
} as const
const end = {
  _tag: "NavigationEnded", navigation, outcome: "committed", seq: 2, at: epoch + 24,
} as const
const decision = {
  _tag: "HydrationDecided", adopted: true, render: "first", href: "/", reason: "match", entries: 3, pending: 2,
  seq: 3, at: epoch + 27,
} as const

it("unions concurrent waits through adoption, ignoring user idle time, server spans and display rounding", () => {
  const wait = { _tag: "RouterPhaseRecorded", phase: "views-queue", seq: 0, navigation } as const
  const events: Array<RouterEvent> = [
    start,
    { ...wait, at: epoch + 15, millis: 9.7, fiberId: 4 },
    { ...wait, at: epoch + 20, millis: 8, fiberId: 5 },
    { ...wait, at: epoch + 24, millis: 24, origin: "server" },
    end,
    decision,
    { _tag: "RenderPhaseRecorded", seq: 0, phase: "dom-patch", label: "city", plan: "adopt", at: epoch + 32, millis: 4 },
    { ...start, by: "user", kind: "push", at: epoch + 1000, seq: 4 },
    { ...end, at: epoch + 1004, seq: 5 },
  ]
  expect(Inspector.collapseSpans(events).gaps).toEqual([
    { startMs: 0, durationMs: 5.3 }, { startMs: 20, durationMs: 8 }, { startMs: 1000, durationMs: 4 },
  ])
})

it("uses the measured width for fast navigations and only marks an actual commit", () => {
  const { commitAtMs, totalMs, gaps, spans } = Inspector.collapseSpans([
    { ...start, by: "user" },
    { _tag: "LoaderEnded", route: RouteId.make("city"), key: "city", outcome: "success", seq: 2, at: epoch + 2, millis: 0 },
    { ...end, at: epoch + 4 },
    { ...decision, at: epoch + 5 },
  ])
  expect(spans[0]).toMatchObject({ durationMs: 0, shape: "diamond" })
  expect(totalMs).toBe(5)
  expect(commitAtMs).toBe(4)
  expect(Inspector.computeRulerTicks(totalMs).at(-1)).toMatchObject({ ms: 5, pct: 100 })
  expect(gaps).toEqual([{ startMs: 0, durationMs: 4 }])
  expect(Inspector.collapseSpans([start, { ...end, outcome: "superseded" }]).commitAtMs).toBeUndefined()
})
