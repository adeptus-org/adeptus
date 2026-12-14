import { Schema } from "effect"
import { ServerTiming } from "./ActionTiming"
import { DataKey, NavigationId, RouteId, RunId, ScreenId } from "../Ids"
import { ExpiryBatch } from "../cache/CacheContract"
import { NavigationKind } from "../Navigation"

/**
 * What the router tells a journal, one event at a time: each is a Schema, so a sink can
 * encode it to send it elsewhere (a devtools panel, a file) and decode it back.
 *
 * Every event carries `seq`, numbered by the router that wrote it from 1 up (zero
 * for inspection samples that do not advance the router's history), and `at`,
 * the time of its `Clock` in milliseconds: a test clock gives a journal that reads the
 * same on every run.
 */
const told = {
  seq: Schema.Int,
  at: Schema.Number,
  /** Opaque writer-local operation shared by its observations, including seq:0
   * samples. Parent operations are explicit links, independent of tracing. */
  operationId: /*#__PURE__*/ Schema.optionalKey(Schema.String),
  parentIds: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Array(Schema.String)),
  /** The span it happened in, if any: where a trace shows it. */
  traceId: /*#__PURE__*/ Schema.optionalKey(Schema.String),
  spanId: /*#__PURE__*/ Schema.optionalKey(Schema.String),
  /** Where the event was written: absent or `"client"` in the browser, `"server"` when carried from SSR. */
  origin: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Literals(["server", "client"])),
}

/** Who asked for a navigation: the reader or the app (`user`: a link, Back,
 * `router.navigate`), a guard's redirect, the router itself (the URL's screen drawn
 * again), or the document's first screen. Only a `user` one is an input to replay. */
export const NavigationBy = /*#__PURE__*/ Schema.Literals(["user", "redirect", "router", "initial"])
export type NavigationBy = typeof NavigationBy.Type

/** A navigation the router started to decide: a link, a form, Back, a reload. */
export const NavigationStarted = /*#__PURE__*/ Schema.TaggedStruct("NavigationStarted", {
  ...told,
  navigation: NavigationId,
  href: Schema.String,
  kind: NavigationKind,
  by: NavigationBy,
})

/** How a navigation ended: its screen drawn (`committed`), another's drawn in its place
 * (`superseded`), cancelled before the URL moved, never committed by the history
 * (`abandoned`), stopped while it was decided or drawn (`interrupted`), or failed. */
export const NavigationOutcome = /*#__PURE__*/ Schema.Literals(["committed", "superseded", "cancelled", "abandoned", "interrupted", "failed"])
export type NavigationOutcome = typeof NavigationOutcome.Type

export const NavigationEnded = /*#__PURE__*/ Schema.TaggedStruct("NavigationEnded", {
  ...told,
  navigation: NavigationId,
  outcome: NavigationOutcome,
  /** The screen drawn, by its tag (`Ready`, `Failed`, `NotFound`…), once committed. */
  screen: /*#__PURE__*/ Schema.optionalKey(Schema.String),
})

/** Why a navigation kept or replaced the mounted page. */
export const ScreenReason = /*#__PURE__*/ Schema.Literals([
  "initial", "reload", "route-changed", "scope-changed", "key-changed", "same-address",
  "path-changed", "layouts-changed", "reused", "loading", "arrived", "failed",
  "invalid", "not-found", "screen-changed",
])
export type ScreenReason = typeof ScreenReason.Type

/** The two sides of an actual publication. Only a Ready screen has a page key. */
export const ScreenIdentityRecorded = /*#__PURE__*/ Schema.TaggedStruct("ScreenIdentityRecorded", {
  ...told,
  navigation: NavigationId,
  previousScreenId: ScreenId,
  screenId: ScreenId,
  previousRoute: /*#__PURE__*/ Schema.NullOr(RouteId),
  nextRoute: /*#__PURE__*/ Schema.NullOr(RouteId),
  previousKey: /*#__PURE__*/ Schema.NullOr(DataKey),
  nextKey: /*#__PURE__*/ Schema.NullOr(DataKey),
  reason: ScreenReason,
})

/** How a load or a run ended. */
export const Outcome = /*#__PURE__*/ Schema.Literals(["success", "failure", "interrupted"])
export type Outcome = typeof Outcome.Type

/** A route's loader was called: the store had no answer it could give. */
export const LoaderStarted = /*#__PURE__*/ Schema.TaggedStruct("LoaderStarted", {
  ...told,
  route: RouteId,
  key: DataKey,
})

/** Structured summary of an Effect `Cause` reason (typed failure, unexpected defect, or fiber interruption). */
export const CauseEntryKind = /*#__PURE__*/ Schema.Literals(["fail", "die", "interrupt"])
export type CauseEntryKind = typeof CauseEntryKind.Type

export const CauseEntry = /*#__PURE__*/ Schema.Struct({
  kind: CauseEntryKind,
  tag: /*#__PURE__*/ Schema.optionalKey(Schema.String),
  message: Schema.String,
  stack: /*#__PURE__*/ Schema.optionalKey(Schema.String),
})
export type CauseEntry = typeof CauseEntry.Type

export const SimulatedWait = /*#__PURE__*/ Schema.Struct({
  ruleId: Schema.String,
  kind: /*#__PURE__*/ Schema.Literals(["delay", "hold"]),
  millis: Schema.Number,
})
export type SimulatedWait = typeof SimulatedWait.Type

/** A response status observed by an adapter. A failed Fetch may have no response. */
export const HttpStatus = /*#__PURE__*/ Schema.Int.check(/*#__PURE__*/ Schema.isBetween({ minimum: 100, maximum: 599 }))

/** A standalone HTTP observation, separate from the router's query cache.
 * Only the reporting adapter can attest to an origin response or reuse. */
export const HttpObservation = /*#__PURE__*/ Schema.Struct({
  route: RouteId,
  cacheLayer: /*#__PURE__*/ Schema.Literals(["browser", "proxy"]),
  fetchStatus: HttpStatus,
  originStatus: /*#__PURE__*/ Schema.NullOr(HttpStatus),
  representation: /*#__PURE__*/ Schema.Literals(["new", "reused", "unobserved"]),
})
export type HttpObservation = typeof HttpObservation.Type

export const HttpReadRecorded = /*#__PURE__*/ Schema.TaggedStruct("HttpReadRecorded", {
  ...told,
  ...HttpObservation.fields,
})

/** Evidence supplied by a single producing read, when observed. */
export const ReadDetails = /*#__PURE__*/ Schema.Struct({
  fetchStatus: /*#__PURE__*/ Schema.optionalKey(HttpStatus),
})
export type ReadDetails = typeof ReadDetails.Type

export const LoaderEnded = /*#__PURE__*/ Schema.TaggedStruct("LoaderEnded", {
  ...told,
  ...ReadDetails.fields,
  route: RouteId,
  key: DataKey,
  outcome: Outcome,
  millis: Schema.Number,
  /** Observed portion of millis spent waiting on injected delays or holds. */
  simulatedMillis: /*#__PURE__*/ Schema.optionalKey(Schema.Number),
  simulatedWaits: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Array(SimulatedWait)),
  /** What it answered, encoded to JSON by the route's schema (or as it was, if it was
   * JSON already): what a replay answers with. Absent if it could not be encoded. */
  data: /*#__PURE__*/ Schema.optionalKey(Schema.Json),
  /** What it failed with, if that was JSON. */
  error: /*#__PURE__*/ Schema.optionalKey(Schema.Json),
  /** Structured Effect `Cause` summary when outcome is not `success`. */
  cause: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Array(CauseEntry)),
})

/** What an action's run is: pending, saved, failed, or forgotten (interrupted before it saved). */
export const RunStatus = /*#__PURE__*/ Schema.Literals(["pending", "done", "error", "forgotten"])
export type RunStatus = typeof RunStatus.Type

/** An action's run, each time its status changes. */
export const ActionRun = /*#__PURE__*/ Schema.TaggedStruct("ActionRun", {
  ...told,
  run: RunId,
  route: RouteId,
  intent: Schema.String,
  href: Schema.String,
  status: RunStatus,
  /** Request-relative durations on the terminal event of a traced form. */
  server: /*#__PURE__*/ Schema.optionalKey(ServerTiming),
  /** The form's text fields, as it was sent: what a replay sends again. Told as it starts. */
  fields: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Record(Schema.String, Schema.String)),
  /** DevTools removed the form inputs. Replaying an empty form could perform a different write. */
  fieldsRedacted: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Literal(true)),
  /** Structured Effect `Cause` summary when `status === "error"`. */
  cause: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Array(CauseEntry)),
})

/** Keys the store made old together: by name (`explicit`) or through what they were built from. */
export const KeysExpired = /*#__PURE__*/ Schema.TaggedStruct("KeysExpired", {
  ...told,
  ...ExpiryBatch.fields,
})

/** A route's data read was satisfied by the cache without calling its loader. */
export const CacheHit = /*#__PURE__*/ Schema.TaggedStruct("CacheHit", {
  ...told,
  route: RouteId,
  key: DataKey,
  stale: Schema.Boolean,
})

/** A guard ran, or the server renderer reused its decision for the same request. */
export const GuardOutcomeKind = /*#__PURE__*/ Schema.Literals(["allow", "redirect", "refuse", "reused"])
export type GuardOutcomeKind = typeof GuardOutcomeKind.Type

export const GuardEvaluated = /*#__PURE__*/ Schema.TaggedStruct("GuardEvaluated", {
  ...told,
  route: RouteId,
  href: Schema.String,
  outcome: GuardOutcomeKind,
  target: /*#__PURE__*/ Schema.optionalKey(Schema.String),
})

/** An optimistic overlay on a cache key was applied, settled, replaced by a newer load, or failed to recompose. */
export const OptimisticPhase = /*#__PURE__*/ Schema.Literals(["apply", "keep", "takeBack", "replaced", "failed"])
export type OptimisticPhase = typeof OptimisticPhase.Type

export const OptimisticUpdated = /*#__PURE__*/ Schema.TaggedStruct("OptimisticUpdated", {
  ...told,
  run: RunId,
  key: DataKey,
  phase: OptimisticPhase,
  depth: Schema.Int,
  epoch: Schema.Int,
})

/** The client decided whether to adopt the server's shipped SSR payload for the first screen. */
export const HydrationDecided = /*#__PURE__*/ Schema.TaggedStruct("HydrationDecided", {
  ...told,
  render: Schema.String,
  href: Schema.String,
  adopted: Schema.Boolean,
  reason: Schema.String,
  entries: Schema.Int,
  pending: Schema.Int,
})

/** A layout or page Layer was opened, reused, or closed. */
export const ScopeAction = /*#__PURE__*/ Schema.Literals(["opened", "reused", "closed"])
export type ScopeAction = typeof ScopeAction.Type

export const ScopeChanged = /*#__PURE__*/ Schema.TaggedStruct("ScopeChanged", {
  ...told,
  route: RouteId,
  action: ScopeAction,
  millis: /*#__PURE__*/ Schema.optionalKey(Schema.Number),
  services: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Array(Schema.String)),
})

/** How a server-shipped pending resource settled on the client. */
export const LateEntryOutcome = /*#__PURE__*/ Schema.Literals(["arrived", "released", "expired", "omitted"])
export type LateEntryOutcome = typeof LateEntryOutcome.Type
export const OmissionReason = /*#__PURE__*/ Schema.Literals(["no-store", "encode"])

export const LateEntrySettled = /*#__PURE__*/ Schema.TaggedStruct("LateEntrySettled", {
  ...told,
  key: DataKey,
  query: Schema.String,
  outcome: LateEntryOutcome,
  /** Client-side reservation time. Never add this to the server's read time. */
  millis: Schema.Number,
  serverMillis: /*#__PURE__*/ Schema.optionalKey(Schema.Number),
  reason: /*#__PURE__*/ Schema.optionalKey(OmissionReason),
  once: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Literal(true)),
})

/** A lazy view module finished importing for a route before screen commit. */
export const ModuleLoaded = /*#__PURE__*/ Schema.TaggedStruct("ModuleLoaded", {
  ...told,
  route: RouteId,
  millis: Schema.Number,
})

/** Sub-phase between data readiness and DOM paint: schema decode, template describe, DOM patch, or ViewTransition. */
export const RenderPhase = /*#__PURE__*/ Schema.Literals(["decode", "template", "dom-patch", "view-transition"])
export type RenderPhase = typeof RenderPhase.Type

export const RouterPhase = /*#__PURE__*/ Schema.Literals([
  "ssr-seed", "first-screen-check", "resources-start",
  "views-queue", "views-prepare", "screen-prepare", "screen-publish", "screen-sync",
  "session-queue", "session-sync", "inspector-attach", "hydration-check",
])
export type RouterPhase = typeof RouterPhase.Type

/** Wall time ending at `at`. Concurrent fibers can overlap, including while suspended. */
const sample = {
  ...told,
  navigation: /*#__PURE__*/ Schema.optionalKey(NavigationId),
  fiberId: /*#__PURE__*/ Schema.optionalKey(Schema.Int),
  millis: Schema.Number,
}

export const RouterPhaseRecorded = /*#__PURE__*/ Schema.TaggedStruct("RouterPhaseRecorded", {
  ...sample,
  phase: RouterPhase,
  label: /*#__PURE__*/ Schema.optionalKey(Schema.String),
})

/** A resource's source is distinct from a level loader. No serialized keys or answers. */
export const ResourceReadRecorded = /*#__PURE__*/ Schema.TaggedStruct("ResourceReadRecorded", {
  ...sample,
  ...ReadDetails.fields,
  route: RouteId,
  resource: Schema.String,
  query: Schema.String,
  source: /*#__PURE__*/ Schema.Literals(["network", "cache", "stale-cache", "storage", "history", "stream", "ssr", "shared"]),
  outcome: Outcome,
  forced: /*#__PURE__*/ Schema.optionalKey(Schema.Boolean),
  storable: /*#__PURE__*/ Schema.optionalKey(Schema.Boolean),
  stale: /*#__PURE__*/ Schema.optionalKey(Schema.Boolean),
})

/** Opt-in observations of a live channel, owned by a mounted scope.
 * The clock for a connection or a message window runs independently of
 * navigation work. No URL, frame body, or application value travels here. */
export const TransportRecorded = /*#__PURE__*/ Schema.TaggedStruct("TransportRecorded", {
  ...told,
  route: RouteId,
  scopeId: Schema.Natural,
  channelId: Schema.Natural,
  transport: /*#__PURE__*/ Schema.Literals(["sse", "websocket"]),
  attempt: Schema.Natural,
  phase: /*#__PURE__*/ Schema.Literals(["connecting", "open", "reconnecting", "closed", "activity", "gap"]),
  elapsedMs: /*#__PURE__*/ Schema.optionalKey(Schema.Number),
  messages: /*#__PURE__*/ Schema.optionalKey(Schema.Natural),
  replayed: /*#__PURE__*/ Schema.optionalKey(Schema.Natural),
  firstSequence: /*#__PURE__*/ Schema.optionalKey(Schema.Natural),
  lastSequence: /*#__PURE__*/ Schema.optionalKey(Schema.Natural),
  missing: /*#__PURE__*/ Schema.optionalKey(Schema.Natural),
})

export const RenderPhaseRecorded = /*#__PURE__*/ Schema.TaggedStruct("RenderPhaseRecorded", {
  ...told,
  phase: RenderPhase,
  label: Schema.String,
  millis: Schema.Number,
  /** Outlet work is classified at draw time. Older journals only timed the pass. */
  plan: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Literals(["mount", "adopt", "update", "watch", "keep"])),
  screenId: /*#__PURE__*/ Schema.optionalKey(ScreenId),
  navigation: /*#__PURE__*/ Schema.optionalKey(NavigationId),
  /** Absent for renderers without counters. Zero is a measured result. */
  patches: /*#__PURE__*/ Schema.optionalKey(Schema.Int),
  mutations: /*#__PURE__*/ Schema.optionalKey(Schema.Int),
  listenerChanges: /*#__PURE__*/ Schema.optionalKey(Schema.Int),
  refChanges: /*#__PURE__*/ Schema.optionalKey(Schema.Int),
  cause: /*#__PURE__*/ Schema.optionalKey(Schema.String),
})

export const RouterEvent = /*#__PURE__*/ Schema.Union([
  NavigationStarted,
  NavigationEnded,
  LoaderStarted,
  LoaderEnded,
  ActionRun,
  KeysExpired,
  CacheHit,
  GuardEvaluated,
  OptimisticUpdated,
  HydrationDecided,
  ScopeChanged,
  LateEntrySettled,
  ModuleLoaded,
  RouterPhaseRecorded,
  ResourceReadRecorded,
  ScreenIdentityRecorded,
  HttpReadRecorded,
  TransportRecorded,
  RenderPhaseRecorded,
])
export type RouterEvent = typeof RouterEvent.Type

/** An event as a piece of the router writes it: the writer numbers and times it. */
export type EventBody = RouterEvent extends infer E ? E extends RouterEvent ? Omit<E, "seq" | "at"> : never : never
