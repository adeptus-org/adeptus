import { Array as Arr, Boolean as Bool, Option, Order } from "effect"
import type { Inspector, Journal } from "@adeptus/core"
import { formatMs, parseReadableKey } from "./TraceLabels"
import * as Rows from "./Rows"
import { BoundedLog } from "./BoundedLog"
import { renderStats, repeatedOf, unchangedUpdate } from "./RenderStats"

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
type Update = typeof Journal.RenderPhaseRecorded.Type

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

const slowLoad = (event: Journal.RouterEvent): event is Load =>
  event._tag === "LoaderEnded" && event.outcome === "success" && event.millis >= 120

const slowestLoad = (loads: ReadonlyArray<Load>) =>
  Option.map(Option.liftPredicate(loads.map(measuredLoad), Arr.isArrayNonEmpty), Arr.max(byElapsed))

const loadBoundary = (event: Journal.RouterEvent) =>
  event._tag === "NavigationStarted" ||
  event._tag === "NavigationEnded" ||
  event._tag === "LoaderStarted" ||
  event._tag === "CacheHit" ||
  event._tag === "LoadJoined"

// A late finish alone says nothing about when the work began. The load must
// start after a retained commit, before any subsequent navigation starts.
const afterCommit = (load: Load, boundaries: Events) => {
  if (load.origin === "server" || !load.operationId) return false
  const start = boundaries.findLast(
    (event) =>
      event._tag === "LoaderStarted" &&
      event.origin !== "server" &&
      event.operationId === load.operationId &&
      event.key === load.key &&
      event.route === load.route &&
      event.seq < load.seq,
  )
  if (!start) return false
  const navigation = boundaries.findLast(
    (event) =>
      event.origin !== "server" &&
      (event._tag === "NavigationStarted" || event._tag === "NavigationEnded") &&
      event.seq < start.seq,
  )
  if (navigation?._tag !== "NavigationEnded" || navigation.outcome !== "committed") return false

  // A later navigation can render the cached layout and join the refresh only
  // after its own commit. A concurrent prefetch's cache hit is not evidence.
  let pending: typeof Journal.NavigationStarted.Type | undefined
  let reused = false
  for (const event of boundaries) {
    if (event.origin === "server" || event.seq <= start.seq || event.seq >= load.seq) continue
    switch (event._tag) {
      case "NavigationStarted":
        if (pending || !event.operationId) return false
        pending = event
        reused = false
        break
      case "CacheHit":
        if (
          pending?.operationId &&
          event.key === load.key &&
          event.route === load.route &&
          event.parentIds?.includes(pending.operationId)
        )
          reused = true
        break
      case "LoadJoined":
        if (pending && event.key === load.key) return false
        break
      case "NavigationEnded":
        if (
          !reused ||
          !pending ||
          event.navigation !== pending.navigation ||
          event.operationId !== pending.operationId ||
          event.outcome !== "committed"
        )
          return false
        pending = undefined
        break
    }
  }
  return !pending
}

const slowLoadFinding = ({ event, elapsed, simulated }: MeasuredLoad, boundaries: Events): AdvisorFinding => {
  const name = parseReadableKey(event.key).name
  const measured = formatMs(elapsed)
  const { timing, gain, evidence } = Bool.match(simulated > 0, {
    onTrue: () => ({
      timing: `${measured} outside Chaos, +${formatMs(simulated)} simulated. `,
      gain: `${measured} outside simulation`,
      evidence: [`${formatMs(simulated)} simulated`],
    }),
    onFalse: () => ({ timing: "", gain: `${measured} measured`, evidence: [] }),
  })
  const background = afterCommit(event, boundaries)
  const { prefix, detail } = Bool.match(simulated > 0 && elapsed < 120, {
    onTrue: () => ({
      prefix: "slow-load-sim",
      detail: "Repeat the navigation with Chaos disabled to compare.",
    }),
    onFalse: () => ({
      prefix: "slow-load",
      detail: background
        ? "This load started after commit and did not delay it. Check how often the app refetches this data."
        : "Check whether the loader delayed commit. If its data can arrive later, consider a streamed resource.",
    }),
  })
  return {
    id: `${prefix}:${event.route}:${name}`,
    severity: Bool.match(!background && elapsed >= 220, { onTrue: () => "problem", onFalse: () => "suggestion" }),
    title: `${event.route} loaded ${name} in ${formatMs(event.millis)}`,
    detail: timing + detail,
    gain,
    evidence: [`#${event.seq} ${name}`, event.route, ...evidence],
    targetSeq: event.seq,
    targetOrigin: event.origin ?? "client",
    targetTab: "timeline",
  }
}

const repeatedDrawFinding = (passes: ReturnType<typeof repeatedOf>[number]): AdvisorFinding => {
  const first = passes[0]
  const stats = renderStats(passes)
  const changes = (stats.listenerChanges ?? 0) + (stats.refChanges ?? 0)
  const causes = new Set(passes.map((pass) => pass.cause ?? "").filter(Boolean))
  return {
    id: `multi-dom-patch:${first.navigation}:${first.screenId}:${first.label}`,
    severity: "suggestion",
    title: `${passes.length} updates on ${first.label} with zero mutation records`,
    detail: Bool.match(changes > 0, {
      onTrue: () =>
        "The renderer changed listeners or refs during these draws. Check which bindings changed before considering reuse.",
      onFalse: () =>
        "Check which inputs triggered these draws. Mutation records only cover changes observed in the outlet subtree.",
    }),
    gain: `${formatMs(stats.totalMs)} measured`,
    evidence: [`navigation #${first.navigation}`, `screen #${first.screenId}`, ...Rows.drawDetails(stats), ...causes],
    targetTab: "timeline",
  }
}

const rejectedHydration = (event: Journal.RouterEvent): event is Hydration =>
  event._tag === "HydrationDecided" && !event.adopted && event.reason !== "no-payload"

const hydrationFinding = ({ reason, href }: Hydration): AdvisorFinding => ({
  id: `hydration-rejected:${reason}`,
  severity: "problem",
  title: `SSR hydration rejected (${reason})`,
  detail: `The client could not adopt the server HTML for ${href}. Verify session identity and payload freshness.`,
  gain: "Check hydration",
  evidence: ["HydrationDecided", reason, href],
  targetTab: "routes",
})

const failedLoad = (event: Journal.RouterEvent): event is Load =>
  event._tag === "LoaderEnded" && event.outcome === "failure"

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
    targetOrigin: origin ?? "client",
    targetTab: "timeline",
  }
}

const freshnessFinding = (snapshot: Inspector.RouterInspectionSnapshot | null) => {
  const stale = snapshot?.cache.filter((entry) => entry.stale) ?? []
  return Option.map(
    Option.liftPredicate(stale, (entries) => entries.length >= 2),
    (entries): AdvisorFinding => ({
      id: `stale-cache:${entries.length}`,
      severity: "suggestion",
      title: `${entries.length} cache entries are stale`,
      detail:
        "Check whether these keys are read again and revalidated. Consider a longer staleTime if the data rarely changes.",
      gain: "Review freshness",
      evidence: entries.slice(0, 3).map((entry) => parseReadableKey(entry.key).name),
      targetTab: "cache",
    }),
  )
}

/**
 * The events each check reads, of those a recording keeps: few of them, so a
 * recording that changes batch by batch updates them at the cost of the batch.
 */
export interface Evidence {
  readonly boundaries: BoundedLog<Journal.RouterEvent>
  readonly slowLoads: BoundedLog<Load>
  readonly updates: BoundedLog<Update>
  readonly rejected: BoundedLog<Hydration>
  readonly failures: BoundedLog<Load>
}

export const noEvidence: Evidence = {
  boundaries: BoundedLog.empty(Infinity),
  slowLoads: BoundedLog.empty(Infinity),
  updates: BoundedLog.empty(Infinity),
  rejected: BoundedLog.empty(Infinity),
  failures: BoundedLog.empty(Infinity),
}

// The recording drops its oldest events first, so those of a check are the oldest it holds.
const kept = <A extends Journal.RouterEvent>(
  log: BoundedLog<A>,
  check: (event: Journal.RouterEvent) => event is A,
  appended: Events,
  dropped: Events,
) => log.drop(dropped.filter(check).length).append(appended.filter(check))

/** The evidence after the recording appended `appended` and pushed out `dropped`. */
export const gather = (evidence: Evidence, appended: Events, dropped: Events): Evidence => ({
  boundaries: kept(evidence.boundaries, loadBoundary, appended, dropped),
  slowLoads: kept(evidence.slowLoads, slowLoad, appended, dropped),
  updates: kept(evidence.updates, unchangedUpdate, appended, dropped),
  rejected: kept(evidence.rejected, rejectedHydration, appended, dropped),
  failures: kept(evidence.failures, failedLoad, appended, dropped),
})

/** Each check contributes one finding at most, except draws grouped by navigation and screen. */
export const findings = (
  evidence: Evidence,
  snapshot: Inspector.RouterInspectionSnapshot | null,
): ReadonlyArray<AdvisorFinding> => [
  ...Option.toArray(
    Option.map(slowestLoad(evidence.slowLoads.items), (load) => slowLoadFinding(load, evidence.boundaries.items)),
  ),
  ...repeatedOf(evidence.updates.items).map(repeatedDrawFinding),
  ...Option.toArray(Option.map(Option.fromUndefinedOr(evidence.rejected.at(0)), hydrationFinding)),
  ...Option.toArray(Option.map(Option.fromUndefinedOr(evidence.failures.at(-1)), failureFinding)),
  ...Option.toArray(freshnessFinding(snapshot)),
]

/** The findings of a whole recording at once. */
export const analyzeSession = (
  events: Events,
  snapshot: Inspector.RouterInspectionSnapshot | null,
): ReadonlyArray<AdvisorFinding> => findings(gather(noEvidence, events, []), snapshot)
