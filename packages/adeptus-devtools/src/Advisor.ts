import { Array as Arr, Boolean as Bool, Option, Order } from "effect"
import { Inspector } from "@adeptus/core"
import type { Journal } from "@adeptus/core"
import * as Rows from "./Rows"
import { renderStats, repeatedUpdates } from "./RenderStats"

export type FindingSeverity = "problem" | "suggestion"

export interface AdvisorFinding {
  readonly id: string
  readonly severity: FindingSeverity
  readonly title: string
  readonly detail: string
  readonly gain: string
  readonly evidence: ReadonlyArray<string>
  readonly targetSeq?: number | undefined
  readonly targetOrigin?: "client" | "server" | undefined
  readonly targetTab?: "timeline" | "cache" | "lab" | "routes" | undefined
}

type Events = ReadonlyArray<Journal.RouterEvent>
type Load = typeof Journal.LoaderEnded.Type
type Hydration = typeof Journal.HydrationDecided.Type

// Simulation belongs to the completed call. Changing the active rules must
// never rewrite old measurements or hide slower calls without simulation.
const measuredLoad = (event: Load) => {
  const simulated = Math.max(0, Math.min(event.millis, event.simulatedMillis ?? 0))
  return { event, simulated, elapsed: event.millis - simulated }
}

type MeasuredLoad = ReturnType<typeof measuredLoad>

const byElapsed = Order.combine(
  Order.mapInput(Order.Number, (load: MeasuredLoad) => load.elapsed),
  Order.mapInput(Order.Number, (load: MeasuredLoad) => load.event.millis),
)

const slowestLoad = (events: Events) => {
  const candidates = events
    .filter((event): event is Load => event._tag === "LoaderEnded" && event.outcome === "success" && event.millis >= 120)
    .map(measuredLoad)
  return Option.map(Option.liftPredicate(candidates, Arr.isArrayNonEmpty), Arr.max(byElapsed))
}

const slowLoadFinding = ({ event, elapsed, simulated }: MeasuredLoad): AdvisorFinding => {
  const name = Inspector.parseReadableKey(event.key).name
  const measured = Inspector.formatMs(elapsed)
  const { timing, gain, evidence } = Bool.match(simulated > 0, {
    onTrue: () => ({
      timing: `${measured} outside Chaos, +${Inspector.formatMs(simulated)} simulated. `,
      gain: `${measured} outside simulation`,
      evidence: [`${Inspector.formatMs(simulated)} simulated`],
    }),
    onFalse: () => ({ timing: "", gain: `${measured} measured`, evidence: [] }),
  })
  const { prefix, detail } = Bool.match(simulated > 0 && elapsed < 120, {
    onTrue: () => ({
      prefix: "slow-load-sim",
      detail: "Repeat the navigation with Chaos disabled to compare.",
    }),
    onFalse: () => ({
      prefix: "slow-load",
      detail: "Check whether the loader delayed commit. If its data can arrive later, consider a streamed resource.",
    }),
  })
  return {
    id: `${prefix}:${event.route}:${name}`,
    severity: Bool.match(elapsed >= 220, { onTrue: () => "problem", onFalse: () => "suggestion" }),
    title: `${event.route} loaded ${name} in ${Inspector.formatMs(event.millis)}`,
    detail: timing + detail,
    gain,
    evidence: [`#${event.seq} ${name}`, event.route, ...evidence],
    targetSeq: event.seq,
    targetOrigin: event.origin,
    targetTab: "timeline",
  }
}

const repeatedDrawFinding = (passes: ReturnType<typeof repeatedUpdates>[number]): AdvisorFinding => {
  const first = passes[0]
  const stats = renderStats(passes)
  const changes = (stats.listenerChanges ?? 0) + (stats.refChanges ?? 0)
  const causes = new Set(passes.map((pass) => pass.cause ?? "").filter(Boolean))
  return {
    id: `multi-dom-patch:${first.navigation}:${first.screenId}:${first.label}`,
    severity: "suggestion",
    title: `${passes.length} updates on ${first.label} with zero mutation records`,
    detail: Bool.match(changes > 0, {
      onTrue: () => "The renderer changed listeners or refs during these draws. Check which bindings changed before considering reuse.",
      onFalse: () => "Check which inputs triggered these draws. Mutation records only cover changes observed in the outlet subtree.",
    }),
    gain: `${Inspector.formatMs(stats.totalMs)} measured`,
    evidence: [`navigation #${first.navigation}`, `screen #${first.screenId}`, ...Rows.drawDetails(stats), ...causes],
    targetTab: "timeline",
  }
}

const rejectedHydration = (events: Events) =>
  Arr.findFirst(events, (event): event is Hydration =>
    event._tag === "HydrationDecided" && !event.adopted && event.reason !== "no-payload")

const hydrationFinding = ({ reason, href }: Hydration): AdvisorFinding => ({
  id: `hydration-rejected:${reason}`,
  severity: "problem",
  title: `SSR hydration rejected (${reason})`,
  detail: `The client could not adopt the server HTML for ${href}. Verify session identity and payload freshness.`,
  gain: "Check hydration",
  evidence: ["HydrationDecided", reason, href],
  targetTab: "routes",
})

const failedLoad = (events: Events) =>
  Arr.findLast(events, (event): event is Load => event._tag === "LoaderEnded" && event.outcome === "failure")

const failureFinding = ({ route, seq, key, cause, origin }: Load): AdvisorFinding => {
  const first = cause?.[0]
  const tag = Option.match(Option.liftPredicate(first?.tag, Boolean), {
    onSome: (value) => ` (${value})`,
    onNone: () => "",
  })
  return {
    id: `loader-failure:${route}:${seq}`,
    severity: "problem",
    ...Bool.match(first?.kind === "die", {
      onTrue: () => ({ title: `Unexpected defect (Die) in ${route}`, gain: "fix defect" }),
      onFalse: () => ({ title: `Typed loader failure in ${route}${tag}`, gain: "handle E" }),
    }),
    detail: first?.message ?? `Loader failed for ${key}. Inspect the Effect Cause tree in the Event pane.`,
    evidence: [`#${seq} LoaderEnded`, route],
    targetSeq: seq,
    targetOrigin: origin,
    targetTab: "timeline",
  }
}

const freshnessFinding = (snapshot: Inspector.RouterInspectionSnapshot | null) => {
  const stale = snapshot?.cache.filter((entry) => entry.stale) ?? []
  return Option.map(Option.liftPredicate(stale, (entries) => entries.length >= 2), (entries): AdvisorFinding => ({
    id: `stale-cache:${entries.length}`,
    severity: "suggestion",
    title: `${entries.length} cache entries are stale`,
    detail: "Check whether these keys are read again and revalidated. Consider a longer staleTime if the data rarely changes.",
    gain: "Review freshness",
    evidence: entries.slice(0, 3).map((entry) => Inspector.parseReadableKey(entry.key).name),
    targetTab: "cache",
  }))
}

/** Each check contributes one finding at most, except draws grouped by navigation and screen. */
export const analyzeSession = (
  events: Events,
  snapshot: Inspector.RouterInspectionSnapshot | null,
): ReadonlyArray<AdvisorFinding> => [
  ...Option.toArray(Option.map(slowestLoad(events), slowLoadFinding)),
  ...repeatedUpdates(events).map(repeatedDrawFinding),
  ...Option.toArray(Option.map(rejectedHydration(events), hydrationFinding)),
  ...Option.toArray(Option.map(failedLoad(events), failureFinding)),
  ...Option.toArray(freshnessFinding(snapshot)),
]
