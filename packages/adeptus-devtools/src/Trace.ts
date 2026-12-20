/**
 * Trace analysis: a navigation's or a submission's journal events as spans on one
 * clock, with its critical path and bottleneck, and the labels the timeline draws.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { Array as Arr, Boolean as Bool, Match, Option, Predicate, Schema } from "effect"
import type { Journal } from "@adeptus/core"
import { constVoid } from "effect/Function"
import { uncovered, type TraceGap } from "./TraceGaps"
import { formatMs, parseReadableKey, serverMillis } from "./TraceLabels"
import {
  actionTone,
  drawDetails,
  httpDetails,
  loadTone,
  navigationTone,
  optimisticTone,
  phaseTitle,
  querySource,
  resourceDetails,
  resourceKind,
  resourceTone,
  screenTitle,
  streamDetails,
  transportDetails,
  type Kind,
  type Tone,
} from "./TraceDetails"

export {
  formatMs,
  formatHrefSegments,
  parseReadableKey,
  shortenId,
  type HrefSegment,
  type ReadableKey,
} from "./TraceLabels"
export { rulerTicks, type RulerTick } from "./TimelineTiming"
export type { TraceGap } from "./TraceGaps"

type RouterEvent = Journal.RouterEvent

const Shape = Schema.Literals(["bar", "diamond"])
const Chip = Schema.Struct({
  text: Schema.String,
  tone: Schema.optionalKey(Schema.Literals(["neutral", "good", "warn", "bad", "opt"])),
})

/**
 * One span of a collapsed trace: what it is, where its bar starts and how long it
 * lasts, in milliseconds from the group's first event, and the events it stands for.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface TraceSpan {
  readonly id: string
  readonly kind: Kind
  readonly shape: typeof Shape.Type
  readonly label: string
  readonly chips: ReadonlyArray<typeof Chip.Type>
  readonly indented: boolean
  readonly startMs: number
  readonly durationMs: number
  /** Text rendered next to or inside the bar (e.g. `729ms`, `apply → keep`, `invalidated +731ms`). */
  readonly barLabel: string
  readonly tone: Tone
  readonly origin?: RouterEvent["origin"]
  readonly key?: string | undefined
  readonly route?: string | undefined
  readonly seq: number
  readonly raw: ReadonlyArray<RouterEvent>
  readonly isBottleneck: boolean
}

/**
 * One load or action on a trace's critical path, and how long it took.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface CriticalStep {
  readonly label: string
  readonly kind: Kind
  readonly millis: number
}

/**
 * A group's events as spans: its total time, when it committed, the gaps no measured
 * work covers, its critical path and its slowest load or action.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface CollapsedTrace {
  readonly totalMs: number
  readonly gaps: ReadonlyArray<TraceGap>
  readonly commitAtMs?: number | undefined
  readonly spans: ReadonlyArray<TraceSpan>
  readonly criticalPath: ReadonlyArray<CriticalStep>
  readonly bottleneck?: { readonly label: string; readonly millis: number; readonly pct: number } | undefined
}

type SpanFields = Pick<TraceSpan, "kind" | "label" | "chips"> & Partial<TraceSpan>
const shape = (ms: number): TraceSpan["shape"] => Bool.match(ms > 0, { onTrue: () => "bar", onFalse: () => "diamond" })
const chip = (text: string) => ({ text })
const chipTone = Match.type<Tone>().pipe(
  Match.when("muted", (): "warn" => "warn"),
  Match.orElse((t) => t),
)
const sameOrigin = (a: RouterEvent, b: RouterEvent) => (a.origin ?? "client") === (b.origin ?? "client")
const runKey = (event: typeof Journal.ActionRun.Type | typeof Journal.OptimisticUpdated.Type) =>
  `${event.origin ?? "client"}:${event.run}`

/** A completed loader may arrive alone when the journal buffer has rotated. */
const loadFields = (
  end: typeof Journal.LoaderEnded.Type,
  relMs: number,
  start?: typeof Journal.LoaderStarted.Type,
): SpanFields => {
  const durationMs = Math.max(0, end.millis)
  const simulation = Option.filter(Option.fromUndefinedOr(end.simulatedMillis), (ms) => ms > 0)
  return {
    kind: "load",
    label: end.route,
    key: end.key,
    route: end.route,
    tone: loadTone[end.outcome],
    chips: [
      chip("loader"),
      chip(parseReadableKey(end.key).name),
      ...Option.toArray(Option.fromUndefinedOr(end.fetchStatus)).map((code) => chip(`Fetch ${code}`)),
      ...Option.toArray(simulation).map((ms) => chip(`${formatMs(ms)} simulated`)),
    ],
    startMs: Bool.match(start !== undefined, {
      onTrue: () => relMs,
      onFalse: () => Math.max(0, relMs - durationMs),
    }),
    durationMs,
    barLabel: formatMs(durationMs),
    origin: end.origin ?? start?.origin,
    seq: end.seq,
    raw: [...Option.toArray(Option.fromUndefinedOr(start)), end],
  }
}

/** A completed pair keeps both journal objects, so selecting the span can
 * still find the original entries even when several measurements have seq 0. */
const project = (events: ReadonlyArray<RouterEvent>, startAt: number) => {
  const spans: Array<TraceSpan> = []
  const consumed = new Set<RouterEvent>()
  const actions = new Set<string>()
  const visit = (event: RouterEvent) => {
    const relMs = Math.max(0, Math.round(event.at - startAt))
    const offset = `+${formatMs(relMs)}`
    const add = (id: string, fields: SpanFields) => {
      const durationMs = fields.durationMs ?? 0
      spans.push({
        id,
        shape: shape(durationMs),
        tone: "neutral",
        indented: false,
        isBottleneck: false,
        startMs: Math.max(0, relMs - durationMs),
        durationMs,
        barLabel: offset,
        seq: event.seq,
        raw: [event],
        origin: event.origin,
        ...fields,
      })
    }
    const durationOrOffset = (ms: number) => Bool.match(ms > 0, { onTrue: () => formatMs(ms), onFalse: () => offset })

    Match.valueTags(event, {
      NavigationStarted: constVoid,
      ScreenIdentityRecorded: (e) =>
        add(`screen-${e.navigation}-${e.screenId}-${spans.length}`, {
          kind: "navigation",
          label: screenTitle(e),
          chips: [chip(e.reason)],
          route: e.nextRoute ?? undefined,
        }),
      NavigationEnded: (e) =>
        add(`nav-${e.seq}`, {
          kind: "navigation",
          label: Bool.match(e.outcome === "committed", { onTrue: () => "commit", onFalse: () => e.outcome }),
          chips: [chip(`→ ${e.screen ?? e.outcome}`)],
          tone: navigationTone(e.outcome),
        }),
      ActionRun: (e) =>
        Bool.match(e.status === "pending", {
          // A paginated trace or a rotated recording can lose the pending event.
          // Keep the report on the completion marker without inventing a client duration.
          onFalse: () => {
            if (e.server && !actions.has(runKey(e))) {
              add(`act-${e.run}-end-${e.seq}`, {
                kind: "action",
                label: e.intent,
                route: e.route,
                tone: actionTone[e.status],
                chips: [chip(`Server ${serverMillis(e.server.totalMs)}`), chip(`run ${e.run}`)],
              })
            }
          },
          onTrue: () => {
            const id = `act-${e.run}-${e.seq}`
            const fields = { kind: "action" as const, label: e.intent, route: e.route }
            const terminal = Arr.findFirst(
              events,
              (other): other is typeof Journal.ActionRun.Type =>
                other._tag === "ActionRun" && sameOrigin(other, e) && other.run === e.run && other.status !== "pending",
            )
            if (Option.isNone(terminal))
              add(id, { ...fields, chips: [chip("action"), { text: "pending", tone: "warn" }] })
            else {
              const end = terminal.value
              actions.add(runKey(e))
              const durationMs = Math.max(0, end.at - e.at)
              add(id, {
                ...fields,
                startMs: relMs,
                durationMs,
                chips: [
                  chip(end.server ? `Server ${serverMillis(end.server.totalMs)}` : "action"),
                  chip(`run ${e.run}`),
                ],
                barLabel: formatMs(durationMs),
                tone: actionTone[end.status],
                raw: [e, end],
                seq: end.seq,
              })
            }
          },
        }),
      OptimisticUpdated: (e) => {
        if (e.phase === "apply") {
          const parsed = parseReadableKey(e.key)
          const id = `opt-${e.run}-${e.seq}`
          const fields = {
            kind: "optimistic" as const,
            label: parsed.name,
            key: e.key,
            indented: actions.has(runKey(e)),
          }
          const chips = (text: string) => [...parsed.chips.map(chip), { text, tone: "opt" as const }]
          const terminal = Arr.findFirst(
            events,
            (other): other is typeof Journal.OptimisticUpdated.Type =>
              other._tag === "OptimisticUpdated" &&
              sameOrigin(other, e) &&
              other.run === e.run &&
              other.key === e.key &&
              other.phase !== "apply",
          )
          add(
            id,
            Option.match(terminal, {
              onNone: () => ({ ...fields, chips: chips("apply"), barLabel: `apply ${offset}` }),
              onSome: (end) => ({
                ...fields,
                chips: chips("optimistic"),
                barLabel: `apply → ${end.phase}`,
                startMs: relMs,
                durationMs: Math.max(0, end.at - e.at),
                tone: optimisticTone[end.phase],
                raw: [e, end],
                seq: end.seq,
              }),
            }),
          )
        }
      },
      KeysExpired: (e) => {
        const key = e.keys[0] ?? "cache"
        const parsed = parseReadableKey(key)
        add(`exp-${e.seq}`, {
          kind: "cache",
          label: parsed.name,
          key,
          indented: actions.size > 0,
          chips: [...parsed.chips.map(chip), ...e.keys.slice(1).map((k) => chip(parseReadableKey(k).name))],
          barLabel: `invalidated ${offset}`,
        })
      },
      LoaderStarted: (e) => {
        const id = `load-${e.seq}`
        const terminal = Arr.findFirst(
          events,
          (other): other is typeof Journal.LoaderEnded.Type =>
            other._tag === "LoaderEnded" &&
            sameOrigin(e, other) &&
            e.route === other.route &&
            e.key === other.key &&
            other.seq > e.seq &&
            !consumed.has(other),
        )
        if (Option.isNone(terminal)) {
          add(id, {
            kind: "load",
            label: e.route,
            key: e.key,
            route: e.route,
            barLabel: `started ${offset}`,
            chips: [chip("loader"), { text: "in flight", tone: "warn" }],
          })
        } else {
          consumed.add(terminal.value)
          add(id, loadFields(terminal.value, relMs, e))
        }
      },
      LoaderEnded: (e) => add(`load-${e.seq}`, loadFields(e, relMs)),
      LoadJoined: (e) =>
        add(`join-${e.seq}`, {
          kind: "cache",
          label: e.route,
          key: e.key,
          route: e.route,
          chips: [chip(parseReadableKey(e.key).name), chip("joined in flight")],
          tone: "neutral",
        }),
      CacheHit: (e) =>
        add(`hit-${e.seq}`, {
          kind: "cache",
          label: e.route,
          key: e.key,
          route: e.route,
          chips: [
            chip(parseReadableKey(e.key).name),
            Bool.match(e.stale, {
              onTrue: () => ({ text: "stale hit", tone: "warn" as const }),
              onFalse: () => ({ text: "cache hit", tone: "good" as const }),
            }),
          ],
          tone: Bool.match(e.stale, { onTrue: () => "muted", onFalse: () => "good" }),
        }),
      GuardEvaluated: (e) => {
        const tone = Bool.match(e.outcome === "refuse", {
          onTrue: () => "bad" as const,
          onFalse: () => "good" as const,
        })
        add(`guard-${e.seq}`, {
          kind: "guard",
          label: e.route,
          route: e.route,
          chips: [chip("guard"), { text: e.outcome, tone }],
          tone,
        })
      },
      HydrationDecided: (e) => {
        const result = Bool.match(e.adopted, {
          onTrue: () => ({ text: "adopted", tone: "good" as const }),
          onFalse: () => ({ text: e.reason, tone: "bad" as const }),
        })
        add(`hyd-${e.seq}`, {
          kind: "hydration",
          label: "Hydration decision",
          chips: [result, chip(`${e.entries} entries`)],
          tone: result.tone,
        })
      },
      ScopeChanged: (e) => {
        const durationMs = e.millis ?? 0
        const services = (e.services ?? []).slice(0, 3).map((s) => chip(s.slice(s.lastIndexOf("/") + 1)))
        add(`scope-${e.seq}`, {
          kind: "scope",
          label: e.route,
          route: e.route,
          chips: [chip("scope"), chip(e.action), ...services],
          durationMs,
          tone: Bool.match(e.action === "opened", { onTrue: () => "good", onFalse: () => "muted" }),
          ...Bool.match(durationMs >= 1, {
            onTrue: () => ({ barLabel: formatMs(durationMs) }),
            onFalse: () => ({ shape: "diamond" as const }),
          }),
        })
      },
      LateEntrySettled: (e) => {
        const parsed = parseReadableKey(e.key)
        const { tone, details } = streamDetails(e)
        add(`late-${e.seq}`, {
          kind: "hydration",
          shape: "bar",
          label: parsed.name || e.query,
          key: e.key,
          tone,
          chips: [
            chip("stream"),
            ...parsed.chips.map(chip),
            { text: e.outcome, tone: chipTone(tone) },
            ...details.map(chip),
          ],
          durationMs: e.millis,
          barLabel: durationOrOffset(e.millis),
        })
      },
      ModuleLoaded: (e) =>
        add(`mod-${e.seq}`, {
          kind: "load",
          shape: "bar",
          label: e.route,
          route: e.route,
          chips: [chip("module")],
          durationMs: e.millis,
          barLabel: formatMs(e.millis),
        }),
      RouterPhaseRecorded: (e) =>
        add(`router-${e.phase}-${spans.length}`, {
          kind: "router",
          label: phaseTitle[e.phase],
          chips: [e.label, ...Option.toArray(Option.fromUndefinedOr(e.fiberId)).map((id) => `fiber #${id}`)]
            .filter(Predicate.isString)
            .filter(Boolean)
            .map(chip),
          durationMs: e.millis,
          barLabel: formatMs(e.millis),
        }),
      HttpReadRecorded: (e) => {
        const { title, origin, body, tone } = httpDetails(e)
        add(`http-${spans.length}`, {
          kind: "cache",
          label: title,
          route: e.route,
          tone,
          chips: [chip(origin), chip(body)],
        })
      },
      TransportRecorded: (e) => {
        const { title, tone, details, millis = 0 } = transportDetails(e)
        add(`transport-${e.scopeId}-${e.channelId}-${spans.length}`, {
          kind: "transport",
          label: title,
          route: e.route,
          tone,
          chips: [{ text: e.phase, tone: chipTone(tone) }, ...details.map(chip)],
          durationMs: millis,
          barLabel: durationOrOffset(millis),
        })
      },
      ResourceReadRecorded: (e) =>
        add(`resource-${e.resource}-${spans.length}`, {
          kind: resourceKind(e),
          label: e.resource,
          route: e.route,
          tone: resourceTone[e.outcome],
          chips: ["resource", querySource(e.source), ...resourceDetails(e), e.route].map(chip),
          durationMs: e.millis,
          barLabel: durationOrOffset(e.millis),
        }),
      RenderPhaseRecorded: (e) =>
        add(`phase-${e.seq}-${e.phase}-${e.at}-${spans.length}`, {
          kind: "dom",
          label: parseReadableKey(e.label).name || e.label,
          chips: [e.phase, ...drawDetails(e)].map(chip),
          durationMs: e.millis,
          barLabel: Bool.match(e.millis === 0, { onTrue: () => "0ms", onFalse: () => formatMs(e.millis) }),
        }),
    })
  }
  for (const event of events) if (!consumed.has(event)) visit(event)
  return spans
}

/**
 * Project a navigation or submit group for both the timeline and MCP.
 *
 * Times are measured from the first event. The critical path lists the load and action
 * bars by start; the longest of them is the bottleneck, with its share of the total.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const collapseSpans = (events: ReadonlyArray<RouterEvent>): CollapsedTrace => {
  const startAt = events[0]?.at ?? 0
  const totalMs = events.reduce((max, event) => Math.max(max, event.at - startAt), 0)
  const commit = Arr.findLast(events, (event) => event._tag === "NavigationEnded" && event.outcome === "committed")
  const commitAtMs = Option.getOrUndefined(Option.map(commit, (event) => Math.max(0, Math.round(event.at - startAt))))
  const spans = project(events, startAt)
  const bars = spans
    .filter((span) => span.shape === "bar" && (span.kind === "action" || span.kind === "load"))
    .sort((a, b) => a.startMs - b.startMs)
  const criticalPath = bars.map(({ label, kind, durationMs }) => ({ label, kind, millis: durationMs }))
  const gaps = uncovered(events, startAt)
  return Arr.match(bars, {
    onEmpty: (): CollapsedTrace => ({ totalMs, commitAtMs, gaps, spans, criticalPath }),
    onNonEmpty: (bars) => {
      const slowest = bars.reduce((a, b) =>
        Bool.match(b.durationMs > a.durationMs, { onTrue: () => b, onFalse: () => a }),
      )
      const pct = Bool.match(totalMs > 0, {
        onTrue: () => Math.min(100, Math.round((slowest.durationMs / totalMs) * 100)),
        onFalse: () => 0,
      })
      return {
        totalMs,
        commitAtMs,
        gaps,
        criticalPath,
        bottleneck: { label: slowest.label, millis: slowest.durationMs, pct },
        spans: spans.map((span) =>
          Bool.match(span === slowest, {
            onTrue: () => ({ ...span, isBottleneck: true }),
            onFalse: () => span,
          }),
        ),
      }
    },
  })
}
