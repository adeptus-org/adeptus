import type { RenderPhaseRecorded, ResourceReadRecorded, RouterPhase } from "../journal/Event"

export const phaseTitle: Record<RouterPhase, string> = {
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

export const resourceKind = ({ source }: typeof ResourceReadRecorded.Type) =>
  source === "network" ? "load" : source === "stream" || source === "ssr" ? "hydration" : "cache"

export const resourceDetails = (event: typeof ResourceReadRecorded.Type): ReadonlyArray<string> => [
  event.source,
  ...(event.forced ? ["forced"] : []),
  ...(event.storable === false ? ["no-store"] : []),
  ...(event.stale && event.source !== "stale-cache" && event.storable !== false ? ["stale"] : []),
  ...(event.outcome === "success" ? [] : [event.outcome]),
]

/** A draw can run several renderer patches or none. Keep missing measurements
 * distinct from an observed zero, including in older recordings. */
export const drawDetails = (event: Pick<typeof RenderPhaseRecorded.Type,
  "plan" | "cause" | "patches" | "mutations" | "listenerChanges" | "refChanges">): ReadonlyArray<string> => [
  ...(event.plan === undefined ? [] : [event.plan]),
  ...(event.cause === undefined ? [] : [event.cause]),
  ...(event.patches === undefined ? [] : [`${event.patches} ${event.patches === 1 ? "element" : "elements"} visited`]),
  ...(event.mutations === undefined ? [] : [`${event.mutations} mutation ${event.mutations === 1 ? "record" : "records"}`]),
  ...(event.listenerChanges === undefined ? [] : [`${event.listenerChanges} listener ${event.listenerChanges === 1 ? "change" : "changes"}`]),
  ...(event.refChanges === undefined ? [] : [`${event.refChanges} ref ${event.refChanges === 1 ? "change" : "changes"}`]),
]
