import { Boolean as Bool, Match, Option, Predicate } from "effect"
import type { RouterEvent } from "../journal/Event"
import { drawDetails, phaseTitle, resourceDetails, resourceKind } from "./Phase"
import { uncovered, type TraceGap } from "./TraceGaps"

type Kind = "navigation" | "load" | "action" | "cache" | "guard" | "optimistic" | "hydration" | "scope" | "dom" | "router"
type Tone = "neutral" | "good" | "bad" | "muted"

/** Shortens long UUIDs / hex hashes (`e5696d41-50d9-4ee1-8dfe-44c16eca044d` -> `e569…044d`). */
export const shortenId = (value: string, head = 4, tail = 4): string =>
  Bool.match(value.length > head + tail + 4 && /^[a-zA-Z0-9_-]+$/.test(value), {
    onFalse: () => value,
    onTrue: () => `${value.slice(0, head)}…${value.slice(-tail)}`,
  })

export interface HrefSegment {
  readonly text: string
  readonly isId: boolean
}

/** Splits `/projects/e5696d41-.../editar` into plain path pieces and shortened ID chips. */
export const formatHrefSegments = (href: string): ReadonlyArray<HrefSegment> => {
  const [pathname = "/", search = ""] = href.split("?")
  const parts = pathname.split("/")
  const out: Array<HrefSegment> = []
  parts.forEach((part, idx) => {
    if (idx > 0) out.push({ text: "/", isId: false })
    if (part.length === 0) return
    const looksLikeId = part.length >= 16 && /^[a-f0-9-]+$/i.test(part)
    if (looksLikeId) {
      out.push({ text: shortenId(part, 8, 4), isId: true })
    } else {
      out.push({ text: part, isId: false })
    }
  })
  if (search.length > 0) out.push({ text: `?${search}`, isId: false })
  if (out.length === 0) out.push({ text: "/", isId: false })
  return out
}

const parseJson = Option.liftThrowable((raw: string): unknown => JSON.parse(raw))

export interface ReadableKey {
  readonly name: string
  readonly chips: ReadonlyArray<string>
}

/** Turns `query:demo/ProjectById:{"id":"e569...044d"}` into `{ name: "ProjectById", chips: ["id e569…044d"] }`. */
export const parseReadableKey = (rawKey: string): ReadableKey => {
  if (!rawKey.startsWith("query:")) {
    return { name: rawKey, chips: [] }
  }
  const rest = rawKey.slice("query:".length)
  const sep = rest.indexOf(":")
  const fullName = Bool.match(sep > 0, { onTrue: () => rest.slice(0, sep), onFalse: () => rest })
  const shortName = Bool.match(fullName.includes("/"), {
    onTrue: () => fullName.slice(fullName.lastIndexOf("/") + 1),
    onFalse: () => fullName,
  })
  const rawArgs = Bool.match(sep > 0, { onTrue: () => rest.slice(sep + 1), onFalse: () => "" })
  const chips: Array<string> = []
  Option.match(parseJson(rawArgs), {
    onNone: () => {},
    onSome: (parsed) => {
      if (!Predicate.isObject(parsed) || Array.isArray(parsed)) return
      for (const [k, v] of Object.entries(parsed)) {
        if (v === undefined) continue
        const formatted = Match.value(v).pipe(
          Match.when(Predicate.isString, (s) => shortenId(s)),
          Match.when(Predicate.isNumber, String),
          Match.when(Predicate.isBoolean, String),
          Match.orElse((other) => JSON.stringify(other)),
        )
        chips.push(`${k} ${formatted}`)
      }
    },
  })
  return { name: shortName, chips }
}

/** Formats milliseconds into human-readable ruler labels (`0`, `500ms`, `1s`, `1.5s`, `1.69s`). */
export const formatMs = (ms: number): string => {
  if (ms === 0) return "0"
  if (ms > 0 && ms < 1) return `${ms.toFixed(1)}ms`
  if (ms < 1000) return `${Math.round(ms)}ms`
  const secs = ms / 1000
  const fixed = Bool.match(Number.isInteger(secs), {
    onTrue: () => String(secs),
    onFalse: () =>
      secs
        .toFixed(Bool.match(secs < 10, { onTrue: () => 2, onFalse: () => 1 }))
        .replace(/\.?0+$/, ""),
  })
  return `${fixed}s`
}

export interface RulerTick {
  readonly ms: number
  readonly label: string
  readonly pct: number
}

const NICE_STEPS = [5, 10, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000] as const

/** Computes 3–5 clean, rounded ruler ticks for a navigation span (`0 · 500ms · 1s · 1.5s`). */
export const computeRulerTicks = (totalMs: number): ReadonlyArray<RulerTick> => {
  if (totalMs < 10) return (totalMs > 0 ? [0, totalMs / 2, totalMs] : [0])
    .map(ms => ({ ms, label: formatMs(ms), pct: totalMs > 0 ? 100 * ms / totalMs : 0 }))
  const safeTotal = totalMs
  const step = NICE_STEPS.find((candidate) => safeTotal / candidate <= 4.5) ?? Math.ceil(safeTotal / 4)
  const ticks: Array<RulerTick> = []
  for (let ms = 0; ms <= safeTotal; ms += step) {
    ticks.push({ ms, label: formatMs(ms), pct: Math.min(100, (ms / safeTotal) * 100) })
  }
  return ticks
}

export interface TraceSpan {
  readonly id: string
  readonly kind: Kind
  readonly shape: "bar" | "diamond"
  readonly label: string
  readonly chips: ReadonlyArray<{ readonly text: string; readonly tone?: "neutral" | "good" | "warn" | "bad" | "opt" }>
  readonly indented: boolean
  readonly startMs: number
  readonly durationMs: number
  /** Text rendered next to or inside the bar (e.g. `729ms`, `apply → keep`, `invalidated +731ms`). */
  readonly barLabel: string
  readonly tone: Tone
  readonly origin?: "server" | "client" | undefined
  readonly key?: string | undefined
  readonly route?: string | undefined
  readonly seq: number
  readonly raw: ReadonlyArray<RouterEvent>
  readonly isBottleneck: boolean
}

export interface CriticalStep {
  readonly label: string
  readonly kind: Kind
  readonly millis: number
}

export interface CollapsedTrace {
  readonly totalMs: number
  readonly gaps: ReadonlyArray<TraceGap>
  readonly commitAtMs?: number | undefined
  readonly spans: ReadonlyArray<TraceSpan>
  readonly criticalPath: ReadonlyArray<CriticalStep>
  readonly bottleneck?: { readonly label: string; readonly millis: number; readonly pct: number } | undefined
}

/**
 * Collapses raw start/end `RouterEvent`s inside a navigation/submit group into merged
 * Gantt spans (`rename pending→done`, `ProjectById apply→keep`, `project-edit loading→ok`)
 * plus diamond instants (`invalidated`, `commit`, `cache hit`, `guard`), and computes the
 * critical path & bottleneck.
 */
export const collapseSpans = (events: ReadonlyArray<RouterEvent>): CollapsedTrace => {
  if (events.length === 0) {
    return { totalMs: 0, spans: [], criticalPath: [], gaps: [] }
  }
  const startAt = events[0]!.at
  const endAt = events.reduce((max, e) => Math.max(max, e.at), startAt)
  const totalMs = Math.max(0, endAt - startAt)

  // Index start events so end events can merge into one span
  const actionStarts = new Map<number, Extract<RouterEvent, { readonly _tag: "ActionRun" }>>()
  const actionSpans = new Map<number, TraceSpan>()
  const optStarts = new Map<string, Extract<RouterEvent, { readonly _tag: "OptimisticUpdated" }>>()

  const spans: Array<TraceSpan> = []
  const consumed = new Set<RouterEvent>()
  let commitAtMs: number | undefined

  // Pre-scan pairs
  for (const e of events) {
    if (e._tag === "ActionRun" && e.status === "pending") {
      actionStarts.set(e.run, e)
    } else if (e._tag === "OptimisticUpdated" && e.phase === "apply") {
      optStarts.set(`${e.run}:${e.key}`, e)
    }
  }

  for (const e of events) {
    if (consumed.has(e)) continue
    const relMs = Math.max(0, Math.round(e.at - startAt))

    Match.valueTags(e, {
      NavigationStarted: () => {
        // Group header already represents NavigationStarted
      },
      NavigationEnded: (ev) => {
        if (ev.outcome === "committed") commitAtMs = relMs
        const screenName = Option.getOrElse(Option.fromUndefinedOr(ev.screen), () => ev.outcome)
        spans.push({
          id: `nav-${ev.seq}`,
          kind: "navigation",
          shape: "diamond",
          label: Bool.match(ev.outcome === "committed", { onTrue: () => "commit", onFalse: () => ev.outcome }),
          chips: [{ text: `→ ${screenName}` }],
          indented: false,
          startMs: relMs,
          durationMs: 0,
          barLabel: `+${formatMs(relMs)}`,
          tone: Match.value(ev.outcome).pipe(
            Match.when("committed", (): Tone => "good"),
            Match.when("failed", (): Tone => "bad"),
            Match.orElse((): Tone => "muted"),
          ),
          origin: ev.origin,
          seq: ev.seq,
          raw: [ev],
          isBottleneck: false,
        })
      },
      ActionRun: (ev) => {
        if (ev.status === "pending") {
          // Check if a matching terminal ActionRun exists in this group
          const endEv = events.find((other): other is Extract<RouterEvent, { readonly _tag: "ActionRun" }> =>
            other._tag === "ActionRun" && (other.origin ?? "client") === (ev.origin ?? "client") &&
            other.run === ev.run && other.status !== "pending")
          if (endEv) {
            consumed.add(endEv)
            const dur = Math.max(0, endEv.at - ev.at)
            const span: TraceSpan = {
              id: `act-${ev.run}-${ev.seq}`,
              kind: "action",
              shape: dur ? "bar" : "diamond",
              label: ev.intent,
              chips: [{ text: "action" }, { text: `run ${ev.run}` }],
              indented: false,
              startMs: relMs,
              durationMs: dur,
              barLabel: formatMs(dur),
              tone: Match.value(endEv.status).pipe(
                Match.when("done", (): Tone => "good"),
                Match.when("error", (): Tone => "bad"),
                Match.orElse((): Tone => "muted"),
              ),
              origin: ev.origin,
              route: ev.route,
              seq: endEv.seq,
              raw: [ev, endEv],
              isBottleneck: false,
            }
            actionSpans.set(ev.run, span)
            spans.push(span)
          } else {
            spans.push({
              id: `act-${ev.run}-${ev.seq}`,
              kind: "action",
              shape: "diamond",
              label: ev.intent,
              chips: [{ text: "action" }, { text: "pending", tone: "warn" }],
              indented: false,
              startMs: relMs,
              durationMs: 0,
              barLabel: `+${formatMs(relMs)}`,
              tone: "neutral",
              origin: ev.origin,
              route: ev.route,
              seq: ev.seq,
              raw: [ev],
              isBottleneck: false,
            })
          }
        }
      },
      OptimisticUpdated: (ev) => {
        if (ev.phase === "apply") {
          const endEv = events.find((other): other is Extract<RouterEvent, { readonly _tag: "OptimisticUpdated" }> =>
            other._tag === "OptimisticUpdated" && (other.origin ?? "client") === (ev.origin ?? "client") &&
            other.run === ev.run && other.key === ev.key && other.phase !== "apply")
          const parsed = parseReadableKey(ev.key)
          if (endEv) {
            consumed.add(endEv)
            const dur = Math.max(0, endEv.at - ev.at)
            spans.push({
              id: `opt-${ev.run}-${ev.seq}`,
              kind: "optimistic",
              shape: dur ? "bar" : "diamond",
              label: parsed.name,
              chips: [...parsed.chips.map((c) => ({ text: c })), { text: "optimistic", tone: "opt" }],
              indented: actionSpans.has(ev.run),
              startMs: relMs,
              durationMs: dur,
              barLabel: `apply → ${endEv.phase}`,
              tone: Match.value(endEv.phase).pipe(
                Match.when("keep", (): Tone => "good"),
                Match.when("takeBack", (): Tone => "bad"),
                Match.when("failed", (): Tone => "bad"),
                Match.orElse((): Tone => "muted"),
              ),
              origin: ev.origin,
              key: ev.key,
              seq: endEv.seq,
              raw: [ev, endEv],
              isBottleneck: false,
            })
          } else {
            spans.push({
              id: `opt-${ev.run}-${ev.seq}`,
              kind: "optimistic",
              shape: "diamond",
              label: parsed.name,
              chips: [...parsed.chips.map((c) => ({ text: c })), { text: "apply", tone: "opt" }],
              indented: actionSpans.has(ev.run),
              startMs: relMs,
              durationMs: 0,
              barLabel: `apply +${formatMs(relMs)}`,
              tone: "neutral",
              origin: ev.origin,
              key: ev.key,
              seq: ev.seq,
              raw: [ev],
              isBottleneck: false,
            })
          }
        }
      },
      KeysExpired: (ev) => {
        const firstKey = ev.keys[0] ?? "cache"
        const parsed = parseReadableKey(firstKey)
        const extraChips = ev.keys.slice(1).map((k) => ({ text: parseReadableKey(k).name }))
        spans.push({
          id: `exp-${ev.seq}`,
          kind: "cache",
          shape: "diamond",
          label: parsed.name,
          chips: [...parsed.chips.map((c) => ({ text: c })), ...extraChips],
          indented: actionSpans.size > 0,
          startMs: relMs,
          durationMs: 0,
          barLabel: `invalidated +${formatMs(relMs)}`,
          tone: "neutral",
          origin: ev.origin,
          key: firstKey,
          seq: ev.seq,
          raw: [ev],
          isBottleneck: false,
        })
      },
      LoaderStarted: (ev) => {
        const endEv = events.find((other): other is Extract<RouterEvent, { readonly _tag: "LoaderEnded" }> =>
          other._tag === "LoaderEnded" && (other.origin ?? "client") === (ev.origin ?? "client") &&
          other.route === ev.route && other.key === ev.key && other.seq > ev.seq && !consumed.has(other))
        const parsed = parseReadableKey(ev.key)
        if (endEv) {
          consumed.add(endEv)
          const dur = Math.max(0, endEv.millis)
          spans.push({
            id: `load-${ev.seq}`,
            kind: "load",
            shape: dur ? "bar" : "diamond",
            label: ev.route,
            chips: [{ text: "loader" }, { text: parsed.name },
              ...(endEv.simulatedMillis ? [{ text: `${formatMs(endEv.simulatedMillis)} simulated` }] : [])],
            indented: false,
            startMs: relMs,
            durationMs: dur,
            barLabel: formatMs(dur),
            tone: Match.value(endEv.outcome).pipe(
              Match.when("success", (): Tone => "good"),
              Match.when("failure", (): Tone => "bad"),
              Match.orElse((): Tone => "muted"),
            ),
            origin: endEv.origin ?? ev.origin,
            key: ev.key,
            route: ev.route,
            seq: endEv.seq,
            raw: [ev, endEv],
            isBottleneck: false,
          })
        } else {
          spans.push({
            id: `load-${ev.seq}`,
            kind: "load",
            shape: "diamond",
            label: ev.route,
            chips: [{ text: "loader" }, { text: "in flight", tone: "warn" }],
            indented: false,
            startMs: relMs,
            durationMs: 0,
            barLabel: `started +${formatMs(relMs)}`,
            tone: "neutral",
            origin: ev.origin,
            key: ev.key,
            route: ev.route,
            seq: ev.seq,
            raw: [ev],
            isBottleneck: false,
          })
        }
      },
      LoaderEnded: (ev) => {
        // Standalone LoaderEnded (e.g. if LoaderStarted was outside the buffer)
        const parsed = parseReadableKey(ev.key)
        const dur = Math.max(0, ev.millis)
        const startMs = Math.max(0, relMs - dur)
        spans.push({
          id: `load-${ev.seq}`,
          kind: "load",
          shape: dur ? "bar" : "diamond",
          label: ev.route,
          chips: [{ text: "loader" }, { text: parsed.name },
            ...(ev.simulatedMillis ? [{ text: `${formatMs(ev.simulatedMillis)} simulated` }] : [])],
          indented: false,
          startMs,
          durationMs: dur,
          barLabel: formatMs(dur),
          tone: Match.value(ev.outcome).pipe(
            Match.when("success", (): Tone => "good"),
            Match.when("failure", (): Tone => "bad"),
            Match.orElse((): Tone => "muted"),
          ),
          origin: ev.origin,
          key: ev.key,
          route: ev.route,
          seq: ev.seq,
          raw: [ev],
          isBottleneck: false,
        })
      },
      CacheHit: (ev) => {
        const parsed = parseReadableKey(ev.key)
        spans.push({
          id: `hit-${ev.seq}`,
          kind: "cache",
          shape: "diamond",
          label: ev.route,
          chips: [
            { text: parsed.name },
            Bool.match(ev.stale, {
              onTrue: () => ({ text: "stale hit", tone: "warn" as const }),
              onFalse: () => ({ text: "cache hit", tone: "good" as const }),
            }),
          ],
          indented: false,
          startMs: relMs,
          durationMs: 0,
          barLabel: `+${formatMs(relMs)}`,
          tone: Bool.match(ev.stale, { onTrue: (): Tone => "muted", onFalse: (): Tone => "good" }),
          origin: ev.origin,
          key: ev.key,
          route: ev.route,
          seq: ev.seq,
          raw: [ev],
          isBottleneck: false,
        })
      },
      GuardEvaluated: (ev) => {
        spans.push({
          id: `guard-${ev.seq}`,
          kind: "guard",
          shape: "diamond",
          label: ev.route,
          chips: [
            { text: "guard" },
            {
              text: ev.outcome,
              tone: Bool.match(ev.outcome === "refuse", {
                onTrue: () => "bad" as const,
                onFalse: () => "good" as const,
              }),
            },
          ],
          indented: false,
          startMs: relMs,
          durationMs: 0,
          barLabel: `+${formatMs(relMs)}`,
          tone: Bool.match(ev.outcome === "refuse", { onTrue: (): Tone => "bad", onFalse: (): Tone => "good" }),
          origin: ev.origin,
          route: ev.route,
          seq: ev.seq,
          raw: [ev],
          isBottleneck: false,
        })
      },
      HydrationDecided: (ev) => {
        spans.push({
          id: `hyd-${ev.seq}`,
          kind: "hydration",
          shape: "diamond",
          label: "Hydration decision",
          chips: [
            Bool.match(ev.adopted, {
              onTrue: () => ({ text: "adopted", tone: "good" as const }),
              onFalse: () => ({ text: ev.reason, tone: "bad" as const }),
            }),
            { text: `${ev.entries} entries` },
          ],
          indented: false,
          startMs: relMs,
          durationMs: 0,
          barLabel: `+${formatMs(relMs)}`,
          tone: Bool.match(ev.adopted, { onTrue: (): Tone => "good", onFalse: (): Tone => "bad" }),
          origin: ev.origin,
          seq: ev.seq,
          raw: [ev],
          isBottleneck: false,
        })
      },
      ScopeChanged: (ev) => {
        const dur = ev.millis ?? 0
        const svcChips = (ev.services ?? []).slice(0, 3).map((s) => {
          const short = s.includes("/") ? s.slice(s.lastIndexOf("/") + 1) : s
          return { text: short }
        })
        spans.push({
          id: `scope-${ev.seq}`,
          kind: "scope",
          shape: dur >= 1 ? "bar" : "diamond",
          label: ev.route,
          chips: [{ text: "scope" }, { text: ev.action }, ...svcChips],
          indented: false,
          startMs: Math.max(0, relMs - dur),
          durationMs: dur,
          barLabel: dur >= 1 ? formatMs(dur) : `+${formatMs(relMs)}`,
          tone: Bool.match(ev.action === "opened", { onTrue: (): Tone => "good", onFalse: (): Tone => "muted" }),
          origin: ev.origin,
          route: ev.route,
          seq: ev.seq,
          raw: [ev],
          isBottleneck: false,
        })
      },
      LateEntrySettled: (ev) => {
        const parsed = parseReadableKey(ev.key)
        const tone: Tone = ev.outcome === "arrived" ? "good" : ev.outcome === "expired" ? "muted" : "bad"
        const chipTone: "good" | "warn" | "bad" = ev.outcome === "arrived" ? "good" : ev.outcome === "expired" ? "warn" : "bad"
        const startMs = Math.max(0, relMs - ev.millis)
        spans.push({
          id: `late-${ev.seq}`,
          kind: "hydration",
          shape: "bar",
          label: parsed.name || ev.query,
          chips: [{ text: "stream" }, ...parsed.chips.map((text) => ({ text })), { text: ev.outcome, tone: chipTone }],
          indented: false,
          startMs,
          durationMs: ev.millis,
          barLabel: ev.millis > 0 ? formatMs(ev.millis) : `+${formatMs(relMs)}`,
          tone,
          origin: ev.origin,
          key: ev.key,
          seq: ev.seq,
          raw: [ev],
          isBottleneck: false,
        })
      },
      ModuleLoaded: (ev) => {
        const startMs = Math.max(0, relMs - ev.millis)
        spans.push({
          id: `mod-${ev.seq}`,
          kind: "load",
          shape: "bar",
          label: ev.route,
          chips: [{ text: "module" }],
          indented: false,
          startMs,
          durationMs: ev.millis,
          barLabel: formatMs(ev.millis),
          tone: "neutral",
          origin: ev.origin,
          route: ev.route,
          seq: ev.seq,
          raw: [ev],
          isBottleneck: false,
        })
      },
      RouterPhaseRecorded: (ev) => {
        spans.push({
          id: `router-${ev.phase}-${spans.length}`,
          kind: "router", shape: ev.millis > 0 ? "bar" : "diamond", label: phaseTitle[ev.phase],
          chips: [
            ...(ev.label ? [{ text: ev.label }] : []),
            ...(ev.fiberId !== undefined ? [{ text: `fiber #${ev.fiberId}` }] : []),
          ],
          indented: false, startMs: Math.max(0, relMs - ev.millis), durationMs: ev.millis,
          barLabel: formatMs(ev.millis), tone: "neutral", origin: ev.origin,
          seq: ev.seq, raw: [ev], isBottleneck: false,
        })
      },
      ResourceReadRecorded: (ev) => {
        spans.push({
          id: `resource-${ev.resource}-${spans.length}`,
          kind: resourceKind(ev), shape: ev.millis > 0 ? "bar" : "diamond",
          label: ev.resource, route: ev.route,
          chips: ["resource", ...resourceDetails(ev), ev.route].map((text) => ({ text })),
          indented: false, startMs: Math.max(0, relMs - ev.millis), durationMs: ev.millis,
          barLabel: ev.millis > 0 ? formatMs(ev.millis) : `+${formatMs(relMs)}`,
          tone: ev.outcome === "failure" ? "bad" : ev.outcome === "interrupted" ? "muted" : "neutral",
          origin: ev.origin, seq: ev.seq, raw: [ev], isBottleneck: false,
        })
      },
      RenderPhaseRecorded: (ev) => {
        const parsed = parseReadableKey(ev.label)
        const startMs = Math.max(0, relMs - ev.millis)
        spans.push({
          id: `phase-${ev.seq}-${ev.phase}-${ev.at}-${spans.length}`,
          kind: "dom",
          shape: ev.millis > 0 ? "bar" : "diamond",
          label: parsed.name || ev.label,
          chips: [ev.phase, ...drawDetails(ev)].map((text) => ({ text })),
          indented: false,
          startMs,
          durationMs: ev.millis,
          barLabel: ev.millis === 0 ? "0ms" : formatMs(ev.millis),
          tone: "neutral",
          origin: ev.origin,
          seq: ev.seq,
          raw: [ev],
          isBottleneck: false,
        })
      },
    })
  }

  // Compute critical path (ordered major bars: actions + loaders) and flag the bottleneck bar
  const majorBars = spans.filter((s) => s.shape === "bar" && (s.kind === "action" || s.kind === "load"))
  const criticalPath: Array<CriticalStep> = majorBars
    .sort((a, b) => a.startMs - b.startMs)
    .map((s) => ({ label: s.label, kind: s.kind, millis: s.durationMs }))

  let bottleneck: CollapsedTrace["bottleneck"]
  let finalSpans: ReadonlyArray<TraceSpan> = spans
  if (majorBars.length > 0) {
    const slowest = majorBars.reduce((a, b) =>
      Bool.match(b.durationMs > a.durationMs, { onTrue: () => b, onFalse: () => a }),
    )
    const pct = totalMs > 0 ? Math.min(100, Math.round((slowest.durationMs / totalMs) * 100)) : 0
    bottleneck = { label: slowest.label, millis: slowest.durationMs, pct }
    finalSpans = spans.map((s) =>
      Bool.match(s.id === slowest.id, { onTrue: () => ({ ...s, isBottleneck: true }), onFalse: () => s }),
    )
  }

  return {
    totalMs,
    commitAtMs,
    gaps: uncovered(events, startAt),
    spans: finalSpans,
    criticalPath,
    bottleneck,
  }
}
