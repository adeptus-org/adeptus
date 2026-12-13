import { Boolean as Bool, Match, Option, Predicate } from "effect"
import type { Journal } from "@adeptus/core"

export type Kind = "navigation" | "load" | "action" | "cache" | "guard" | "optimistic" | "hydration" | "scope" | "dom" | "router"
export type Tone = "neutral" | "good" | "bad" | "muted"

export const loadTone = { success: "good", failure: "bad", interrupted: "muted" } as const
export const actionTone = { pending: "neutral", done: "good", error: "bad", forgotten: "muted" } as const
export const guardTone = { allow: "good", reused: "good", refuse: "bad", redirect: "neutral" } as const
export const optimisticTone = { apply: "neutral", keep: "good", takeBack: "bad", failed: "bad", replaced: "muted" } as const
export const resourceTone = { success: "neutral", failure: "bad", interrupted: "muted" } as const
export const navigationTone = Match.type<typeof Journal.NavigationEnded.Type.outcome>().pipe(
  Match.when("committed", (): Tone => "good"),
  Match.when("failed", (): Tone => "bad"),
  Match.orElse((): Tone => "muted"),
)

export const phaseTitle: Record<Journal.RouterPhase, string> = {
  "ssr-seed": "Read SSR data and reserve streams",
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

export const resourceDetails = (event: typeof Journal.ResourceReadRecorded.Type): ReadonlyArray<string> => [
  event.source,
  event.forced && "forced",
  event.storable === false && "no-store",
  event.stale && event.source !== "stale-cache" && event.storable !== false && "stale",
  event.outcome !== "success" && event.outcome,
].filter(Predicate.isString)

const count = (value: number | undefined, unit: string, suffix = "") =>
  Option.getOrUndefined(Option.map(Option.fromUndefinedOr(value), n =>
    `${n} ${unit}${Bool.match(n === 1, { onTrue: () => "", onFalse: () => "s" })}${suffix}`))

/** Preserve the distinction between zero and an absent measurement. */
export const drawDetails = (event: Pick<typeof Journal.RenderPhaseRecorded.Type,
  "plan" | "cause" | "patches" | "mutations" | "listenerChanges" | "refChanges">): ReadonlyArray<string> => [
  event.plan,
  event.cause,
  count(event.patches, "element", " visited"),
  count(event.mutations, "mutation record"),
  count(event.listenerChanges, "listener change"),
  count(event.refChanges, "ref change"),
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
