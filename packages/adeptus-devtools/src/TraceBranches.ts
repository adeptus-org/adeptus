import { Array as Arr, Boolean as Bool, Match, Option } from "effect"
import { constUndefined } from "effect/Function"
import type { Journal } from "@adeptus/core"
import type { TraceSpan } from "./Trace"
import type { TimelineEntry } from "./Timeline"

const phases = {
  query: "Server queries",
  "ssr-seed": "Initial data",
  "first-screen-check": "Initial data",
  "views-queue": "Views",
  "views-prepare": "Views",
  "screen-prepare": "Screen",
  "screen-publish": "Screen",
  "screen-sync": "Screen",
  "resources-start": "Resource delivery",
  "session-queue": "Session & hydration",
  "session-sync": "Session & hydration",
  "inspector-attach": "Session & hydration",
  "hydration-check": "Session & hydration",
} as const satisfies Record<Journal.RouterPhase, string>

const delivery = (_: unknown, _span: TraceSpan, delivered: boolean) =>
  Bool.match(delivered, { onTrue: () => "Resource delivery", onFalse: () => "Initial data" })

const family = Match.fn((span: TraceSpan, _delivered: boolean) => span.raw[0]).pipe(
  Match.when({ _tag: "TransportRecorded", phase: "activity" }, () => "Message windows"),
  Match.tags({
    RouterPhaseRecorded: ({ phase }) => phases[phase],
    LoadJoined: () => "Shared loads",
    CacheHit: () => "Cache reads",
    ResourceReadRecorded: (event) =>
      Bool.match(event.source === "history", {
        onTrue: () => "History reads",
        onFalse: () => "Resource delivery",
      }),
    HydrationDecided: () => "Session & hydration",
    LateEntrySettled: delivery,
    ModuleLoaded: () => "Views",
  }),
  Match.tag("ScopeChanged", "GuardEvaluated", () => "Route checks"),
  Match.when({ _tag: "RenderPhaseRecorded", phase: "decode" }, delivery),
  Match.tag("RenderPhaseRecorded", () => "DOM updates"),
  Match.orElse(constUndefined),
)

/** Group only adjacent siblings in journal order. Use the full trace before
 * filtering so hiding a commit cannot merge work across that boundary. */
export const traceBranches = (
  groupId: string,
  spans: ReadonlyArray<TraceSpan>,
  visible: ReadonlyArray<TimelineEntry>,
) => {
  const byEvent = new Map(visible.map((entry) => [entry.raw, entry]))
  const commit = spans.findIndex((span) => span.raw[0]?._tag === "NavigationEnded")
  const items = spans.map((span, index) => ({
    span,
    index,
    label: family(span, commit >= 0 && index > commit),
  }))
  const runs = Arr.match(items, {
    onEmpty: () => [],
    onNonEmpty: (rows) => Arr.groupWith(rows, (a, b) => a.label !== undefined && a.label === b.label),
  })
  return Arr.getSomes(
    runs.map((run) => {
      const { label = "", index } = run[0]
      // Prefer the completed event. A search may only match the start.
      const children = Arr.getSomes(
        run.map(({ span }) =>
          Arr.findLast(span.raw, (event) => Option.fromUndefinedOr(byEvent.get(event))).pipe(
            Option.map((entry) => ({ span, entry })),
          ),
        ),
      )
      const hasHeader = label !== "" && (run.length > 1 || label === "DOM updates")
      const compact =
        label !== "DOM updates" &&
        label !== "Views" &&
        run.every(
          ({ span }) => span.tone !== "bad" && !span.isBottleneck && !span.chips.some((chip) => chip.tone === "warn"),
        )
      return Option.map(Option.liftPredicate(children, Arr.isArrayNonEmpty), (rows) => ({
        key: `branch:${groupId}:${index}:${label}`,
        label,
        hasHeader,
        compact,
        rows,
      }))
    }),
  )
}

export type TraceBranch = ReturnType<typeof traceBranches>[number]
export type TraceRow = TraceBranch["rows"][number]
