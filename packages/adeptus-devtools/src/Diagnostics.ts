/**
 * Diagnoses of a navigation or a server-rendered load, read from its journal events:
 * what blocked its commit, what loaded after, and the server, hydration and client lanes.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { Schema } from "effect"
import type { Journal } from "@adeptus/core"

type RouterEvent = Journal.RouterEvent

/**
 * How much a finding matters: a warning, information, or a sign that something went well.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const DiagnosticSeverity = Schema.Literals(["warn", "info", "good"])
export type DiagnosticSeverity = typeof DiagnosticSeverity.Type

/**
 * One actionable human-readable diagnosis for a navigation or SSR load.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const DiagnosticFinding = Schema.Struct({
  severity: DiagnosticSeverity,
  title: Schema.String,
  detail: Schema.String,
  route: Schema.optionalKey(Schema.String),
  key: Schema.optionalKey(Schema.String),
  millis: Schema.optionalKey(Schema.Number),
})
export type DiagnosticFinding = typeof DiagnosticFinding.Type

/**
 * Analysis of a single navigation group: commit boundary, blocking vs post-commit loads, and findings.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface NavigationDiagnosis {
  /** Sequence number of the `NavigationEnded` event that committed the screen, if any. */
  readonly commitSeq?: number | undefined
  /** Total time spent waiting before commit (`when-ready`), in milliseconds. */
  readonly commitMillis?: number | undefined
  /** Loaders that finished before commit (directly blocked `when-ready` or SSR). */
  readonly blockingLoadCount: number
  /** Loaders that finished after commit (resources, skeletons, background revalidations). */
  readonly postCommitLoadCount: number
  /** Actionable human-readable findings (bottleneck, stale refetch, skeleton delay, etc.). */
  readonly findings: ReadonlyArray<DiagnosticFinding>
}

/**
 * Analyzes the events belonging to one navigation/SSR group to answer:
 * - What blocked `when-ready` / first paint and what was the bottleneck?
 * - What loaded *after* commit (causing skeletons or staggered mounting)?
 * - Were there redundant client refetches or stale cache hits after SSR?
 *
 * @since 0.1.0
 * @category DevTools
 */
export const diagnoseNavigation = (events: ReadonlyArray<RouterEvent>): NavigationDiagnosis => {
  const navStart = events.find((e) => e._tag === "NavigationStarted")
  const navEnd = events.find((e) => e._tag === "NavigationEnded")
  const commitSeq = navEnd?.seq
  const commitMillis = navStart && navEnd ? Math.max(0, Math.round(navEnd.at - navStart.at)) : undefined
  const isServer = events.some((e) => e.origin === "server")

  const commitIndex = navEnd ? events.indexOf(navEnd) : -1
  const beforeCommit = commitIndex === -1 ? events : events.slice(0, commitIndex + 1)
  const afterCommit = commitIndex === -1 ? [] : events.slice(commitIndex + 1)

  const blockingLoads = beforeCommit.filter(
    (e): e is Extract<RouterEvent, { readonly _tag: "LoaderEnded" }> => e._tag === "LoaderEnded",
  )
  const postCommitLoads = afterCommit.filter(
    (e): e is Extract<RouterEvent, { readonly _tag: "LoaderEnded" }> => e._tag === "LoaderEnded",
  )
  const staleHits = events.filter(
    (e): e is Extract<RouterEvent, { readonly _tag: "CacheHit" }> => e._tag === "CacheHit" && e.stale,
  )
  const failedLoads = events.filter(
    (e): e is Extract<RouterEvent, { readonly _tag: "LoaderEnded" }> =>
      e._tag === "LoaderEnded" && e.outcome === "failure",
  )

  const findings: Array<DiagnosticFinding> = []

  // 1. Slowest blocking loader (the bottleneck of `when-ready` or SSR)
  if (blockingLoads.length > 0) {
    const slowest = blockingLoads.reduce((a, b) => (b.millis > a.millis ? b : a))
    const pct =
      commitMillis && commitMillis > 0 ? Math.min(100, Math.round((slowest.millis / commitMillis) * 100)) : undefined
    const slowMs = Math.round(slowest.millis)
    if (slowMs >= 100 || (pct !== undefined && pct >= 60)) {
      findings.push({
        severity: slowMs >= 300 ? "warn" : "info",
        title: `Bottleneck: ${slowest.route} (${slowMs}ms${pct !== undefined ? ` · ${pct}%` : ""})`,
        detail: isServer
          ? `Blocked SSR HTML response for ${slowMs}ms on key ${slowest.key}.`
          : `Blocked when-ready commit for ${slowMs}ms on key ${slowest.key}.`,
        route: slowest.route,
        key: slowest.key,
        millis: slowMs,
      })
    }
  }

  // 2. Post-commit loads (resources / skeletons / staggered mounting)
  if (postCommitLoads.length > 0) {
    const maxPost = Math.round(Math.max(...postCommitLoads.map((l) => l.millis)))
    const names = [...new Set(postCommitLoads.map((l) => l.route))].join(", ")
    findings.push({
      severity: maxPost >= 250 ? "warn" : "info",
      title: `${postCommitLoads.length} post-commit load${postCommitLoads.length === 1 ? "" : "s"} (${maxPost}ms)`,
      detail: `Mounted after commit (${names}) — skeletons or stale placeholders were visible for up to ${maxPost}ms.`,
      millis: maxPost,
    })
  }

  // 3. Stale cache hits triggering background revalidation
  if (staleHits.length > 0) {
    const keys = [...new Set(staleHits.map((h) => h.route))].join(", ")
    findings.push({
      severity: "info",
      title: `${staleHits.length} stale hit${staleHits.length === 1 ? "" : "s"} (${keys})`,
      detail: "Rendered immediately with cached/SSR data, then revalidated in the background.",
    })
  }

  // 4. Failed loaders
  if (failedLoads.length > 0) {
    findings.push({
      severity: "warn",
      title: `${failedLoads.length} failed loader${failedLoads.length === 1 ? "" : "s"}`,
      detail: failedLoads.map((l) => `${l.route} (${l.key})`).join(", "),
    })
  }

  // 5. Fast commit confirmation when nothing was slow
  if (findings.length === 0 && commitMillis !== undefined && navEnd?.outcome === "committed") {
    findings.push({
      severity: "good",
      title: isServer ? `Fast SSR (${commitMillis}ms)` : `Instant commit (${commitMillis}ms)`,
      detail:
        blockingLoads.length === 0
          ? "Served from cache with zero blocking loads."
          : `${blockingLoads.length} loader(s) finished quickly.`,
      millis: commitMillis,
    })
  }

  return {
    commitSeq,
    commitMillis,
    blockingLoadCount: blockingLoads.length,
    postCommitLoadCount: postCommitLoads.length,
    findings,
  }
}

/**
 * One bar of a server-rendering waterfall: its lane, what it was, and where it sits in
 * milliseconds from the start of the waterfall.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface WaterfallSpan {
  readonly lane: "server" | "hydration" | "client"
  readonly label: string
  readonly detail: string
  readonly kind: "load" | "guard" | "cache" | "hydration" | "commit"
  readonly offsetMs: number
  readonly durationMs: number
  readonly tone: "good" | "warn" | "bad" | "neutral"
}

/**
 * A server-rendered load laid out in lanes: its total, server and client times and its
 * bars.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface SsrWaterfall {
  readonly totalMs: number
  readonly serverMs: number
  readonly clientMs: number
  readonly spans: ReadonlyArray<WaterfallSpan>
}

/**
 * Lay out the server, hydration and client lanes. Operation lengths come from
 * journal measurements. Marker widths and inter-lane spacing are presentation
 * values and must not be reported as measured latency.
 *
 * Without server events or a hydration decision, the waterfall is empty.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const buildSsrWaterfall = (events: ReadonlyArray<RouterEvent>): SsrWaterfall => {
  const serverEvents = events.filter((e) => e.origin === "server")
  const hydration = events.find(
    (e): e is Extract<RouterEvent, { readonly _tag: "HydrationDecided" }> => e._tag === "HydrationDecided",
  )
  if (serverEvents.length === 0 && !hydration) {
    return { totalMs: 0, serverMs: 0, clientMs: 0, spans: [] }
  }

  const spans: Array<WaterfallSpan> = []

  // Server lane: measured relative to the first server event
  const serverOrigin = serverEvents[0]?.at ?? 0
  let serverMs = 0
  for (const e of serverEvents) {
    if (e._tag === "LoaderEnded") {
      const endMs = Math.max(0, Math.round(e.at - serverOrigin))
      const dur = Math.max(1, Math.round(e.millis))
      const startMs = Math.max(0, endMs - dur)
      serverMs = Math.max(serverMs, startMs + dur)
      spans.push({
        lane: "server",
        label: e.route,
        detail: `${e.key} · ${dur}ms`,
        kind: "load",
        offsetMs: startMs,
        durationMs: dur,
        tone: e.outcome === "failure" ? "bad" : dur >= 300 ? "warn" : "good",
      })
    } else if (e._tag === "NavigationEnded") {
      const endMs = Math.max(0, Math.round(e.at - serverOrigin))
      serverMs = Math.max(serverMs, endMs)
      spans.push({
        lane: "server",
        label: "SSR commit",
        detail: `${e.outcome} · ${endMs}ms`,
        kind: "commit",
        offsetMs: Math.max(0, endMs - 4),
        durationMs: 4,
        tone: e.outcome === "committed" ? "good" : "bad",
      })
    }
  }

  // Hydration marker right after server completes
  const hydOffset = serverMs + 2
  if (hydration) {
    spans.push({
      lane: "hydration",
      label: hydration.adopted ? "Adopted" : `Rejected (${hydration.reason})`,
      detail: `${hydration.entries} entries · ${hydration.pending} pending`,
      kind: "hydration",
      offsetMs: hydOffset,
      durationMs: 6,
      tone: hydration.adopted ? "good" : "bad",
    })
  }

  // Client follow-up lane: events belonging to the initial client hydration/load
  const clientStartIdx = hydration ? events.indexOf(hydration) : serverEvents.length
  const firstClientNav = events.find(
    (e) => e.origin !== "server" && e._tag === "NavigationStarted" && e.by === "initial",
  )
  const clientOrigin = firstClientNav?.at ?? hydration?.at ?? 0
  let clientMs = 0

  // Collect client events until the first user-initiated navigation
  for (const e of events.slice(Math.max(0, clientStartIdx))) {
    if (e.origin === "server") continue
    if (e._tag === "NavigationStarted" && e.by === "user") break
    if (e._tag === "LoaderEnded") {
      const endRel = Math.max(0, Math.round(e.at - clientOrigin))
      const dur = Math.max(1, Math.round(e.millis))
      const startRel = Math.max(0, endRel - dur)
      clientMs = Math.max(clientMs, startRel + dur)
      spans.push({
        lane: "client",
        label: e.route,
        detail: `${e.key} · ${dur}ms`,
        kind: "load",
        offsetMs: hydOffset + 8 + startRel,
        durationMs: dur,
        tone: e.outcome === "failure" ? "bad" : "warn",
      })
    } else if (e._tag === "CacheHit") {
      const rel = Math.max(0, Math.round(e.at - clientOrigin))
      clientMs = Math.max(clientMs, rel + 2)
      spans.push({
        lane: "client",
        label: `${e.route} (${e.stale ? "stale" : "fresh"})`,
        detail: e.key,
        kind: "cache",
        offsetMs: hydOffset + 8 + rel,
        durationMs: 4,
        tone: e.stale ? "warn" : "good",
      })
    }
  }

  const totalMs = Math.max(1, hydOffset + 8 + clientMs)
  return { totalMs, serverMs, clientMs, spans }
}
