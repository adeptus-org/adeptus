import { Boolean as Bool, Match, Option, Predicate, Schema } from "effect"
import type { Journal } from "@adeptus/core"

/**
 * What a row or span of the timeline is about, which picks its color and lane.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const Kind = Schema.Literals([
  "navigation",
  "load",
  "action",
  "cache",
  "guard",
  "optimistic",
  "hydration",
  "dom",
  "scope",
  "router",
  "transport",
])
export type Kind = typeof Kind.Type

/**
 * How a row or span reads at a glance: as usual, good, bad or muted.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const Tone = Schema.Literals(["neutral", "good", "bad", "muted"])
export type Tone = typeof Tone.Type

export const loadTone: Record<Journal.Outcome, Tone> = { success: "good", failure: "bad", interrupted: "muted" }
export const actionTone: Record<Journal.RunStatus, Tone> = {
  pending: "neutral",
  done: "good",
  error: "bad",
  forgotten: "muted",
}
export const guardTone: Record<Journal.GuardOutcomeKind, Tone> = {
  allow: "good",
  reused: "good",
  refuse: "bad",
  redirect: "neutral",
}
export const optimisticTone: Record<Journal.OptimisticPhase, Tone> = {
  apply: "neutral",
  keep: "good",
  takeBack: "bad",
  failed: "bad",
  replaced: "muted",
}
export const resourceTone: Record<Journal.Outcome, Tone> = { success: "neutral", failure: "bad", interrupted: "muted" }
export const navigationTone = Match.type<typeof Journal.NavigationEnded.Type.outcome>().pipe(
  Match.when("committed", (): Tone => "good"),
  Match.when("failed", (): Tone => "bad"),
  Match.orElse((): Tone => "muted"),
)

export const screenTitle = ({ previousScreenId, screenId }: typeof Journal.ScreenIdentityRecorded.Type) =>
  Bool.match(previousScreenId === screenId, {
    onTrue: () => `Screen #${screenId}`,
    onFalse: () => `Screen #${previousScreenId} → #${screenId}`,
  })

export const phaseTitle: Record<Journal.RouterPhase, string> = {
  "ssr-seed": "Read SSR data and reserve streams",
  query: "Server query",
  "first-screen-check": "Check history and cache",
  "resources-start": "Bind screen resources and start refreshes",
  "views-queue": "Wait for view fiber",
  "views-prepare": "Prepare views",
  "screen-prepare": "Build screen",
  "screen-publish": "Publish screen",
  "screen-sync": "Sync screen",
  "session-queue": "Wait for session fiber",
  "session-sync": "Sync session",
  "inspector-attach": "Attach inspector",
  "hydration-check": "Check hydration",
}

export const resourceKind = Match.fn((event: typeof Journal.ResourceReadRecorded.Type) => event.source).pipe(
  Match.when("network", (): Kind => "load"),
  Match.whenOr("stream", "ssr", (): Kind => "hydration"),
  Match.orElse((): Kind => "cache"),
)

export const httpDetails = (event: Journal.HttpObservation) => {
  const tone: Tone = Match.value(event).pipe(
    Match.withReturnType<Tone>(),
    Match.when(
      (e) => e.fetchStatus >= 400,
      () => "bad",
    ),
    Match.when(
      (e) => e.originStatus !== null && e.originStatus >= 400,
      () => "muted",
    ),
    Match.orElse(() => "neutral"),
  )
  return {
    title: `Fetch ${event.fetchStatus}`,
    origin: `Origin ${event.originStatus ?? "unobserved"}`,
    body: `Body ${event.representation}`,
    tone,
  }
}

// The store's "network" source means the producer ran. That producer can
// compute locally, or Fetch can return a response from an HTTP cache.
export const querySource = Match.type<typeof Journal.ResourceReadRecorded.Type.source>().pipe(
  Match.when("network", () => "query producer"),
  Match.orElse((source) => source),
)

export const resourceDetails = (event: typeof Journal.ResourceReadRecorded.Type): ReadonlyArray<string> =>
  [
    event.fetchStatus !== undefined && `Fetch ${event.fetchStatus}`,
    event.forced && "forced",
    event.storable === false && "no-store",
    event.stale && event.source !== "stale-cache" && event.storable !== false && "stale",
    event.outcome !== "success" && event.outcome,
  ].filter(Predicate.isString)

const count =
  (unit: string, suffix = "") =>
  (n: number): string =>
    `${n} ${unit}${Bool.match(n === 1, { onTrue: () => "", onFalse: () => "s" })}${suffix}`

export const messageCount = count("message")
export const transportNames = { sse: "SSE", websocket: "WebSocket" }
export const transportName = ({
  transport,
  channelId,
}: Pick<typeof Journal.TransportRecorded.Type, "transport" | "channelId">) =>
  `${transportNames[transport]} #${channelId}`

// Only setup is a wait. A volume window or a socket's lifetime must never
// render as blocking work, even when the connection stays open for hours.
export const transportDetails = (event: typeof Journal.TransportRecorded.Type) => {
  const tone = Match.value(event.phase).pipe(
    Match.when("open", (): Tone => "good"),
    Match.when("gap", (): Tone => "muted"),
    Match.orElse((): Tone => "neutral"),
  )
  const { firstSequence, lastSequence } = event
  const details = [
    event.missing !== undefined && `${event.missing} missing`,
    ...Option.toArray(Option.fromUndefinedOr(event.messages)).map(messageCount),
    event.replayed !== undefined && `${event.replayed} replayed`,
    firstSequence !== undefined &&
      lastSequence !== undefined &&
      Bool.match(firstSequence === lastSequence, {
        onTrue: () => `#${firstSequence}`,
        onFalse: () => `#${firstSequence}–#${lastSequence}`,
      }),
    `attempt ${event.attempt}`,
    `scope #${event.scopeId}`,
    event.route,
  ].filter(Predicate.isString)
  const millis = Option.getOrUndefined(
    Option.filter(Option.fromUndefinedOr(event.elapsedMs), () => event.phase === "open"),
  )
  return { title: transportName(event), tone, details, millis }
}

type DrawCounted = "plan" | "cause" | "patches" | "mutations" | "listenerChanges" | "refChanges"
/** What a draw said of itself, or a sum of draws: a counter only some of them said is unknown. */
type DrawCounts = { readonly [K in DrawCounted]?: (typeof Journal.RenderPhaseRecorded.Type)[K] | undefined }

/**
 * The words that describe a redraw: its plan and cause, then its counts of elements
 * visited, mutations, listener and ref changes.
 *
 * Preserve the distinction between zero and an absent measurement.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const drawDetails = (event: DrawCounts): ReadonlyArray<string> =>
  [
    event.plan,
    event.cause,
    ...Option.toArray(Option.fromUndefinedOr(event.patches)).map(count("element", " visited")),
    ...Option.toArray(Option.fromUndefinedOr(event.mutations)).map(count("mutation record")),
    ...Option.toArray(Option.fromUndefinedOr(event.listenerChanges)).map(count("listener change")),
    ...Option.toArray(Option.fromUndefinedOr(event.refChanges)).map(count("ref change")),
  ].filter(Predicate.isString)

/** The client measures a reservation. The server reports its own read on a
 * separate clock, so its duration is a label, never extra time on the bar. */
export const streamDetails = (event: typeof Journal.LateEntrySettled.Type) => {
  const tone = Match.value(event).pipe(
    Match.when({ outcome: "arrived" }, (): Tone => "good"),
    Match.when({ outcome: "expired" }, (): Tone => "muted"),
    Match.when({ outcome: "omitted", reason: "no-store" }, (): Tone => "neutral"),
    Match.orElse((): Tone => "bad"),
  )
  const details = [
    event.reason,
    event.once && "once",
    ...Option.toArray(Option.fromUndefinedOr(event.serverMillis)).map((ms) => `SSR ${ms}ms`),
  ].filter(Predicate.isString)
  return { tone, details }
}
