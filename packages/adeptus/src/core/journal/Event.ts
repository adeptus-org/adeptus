import { Schema } from "effect"
import { ServerTiming } from "./ActionTiming"
import { DataKey, NavigationId, RouteId, RunId, ScreenId } from "../Ids"
import { ExpiryBatch, Lifetime } from "../cache/CacheContract"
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
 * again), or the document's first screen. Only a `user` one is an input to replay.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const NavigationBy = /*#__PURE__*/ Schema.Literals(["user", "redirect", "router", "initial"])
export type NavigationBy = typeof NavigationBy.Type

/** A navigation the router started to decide: a link, a form, Back, a reload.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const NavigationStarted = /*#__PURE__*/ Schema.TaggedStruct("NavigationStarted", {
  ...told,
  /** Correlates the request with its decision and any screen it publishes. */
  navigation: NavigationId,
  /** Destination requested before guards or redirects run. */
  href: Schema.String,
  /** History operation requested for this destination. */
  kind: NavigationKind,
  /** Initiator of the request. Replay uses user-initiated requests as inputs. */
  by: NavigationBy,
})

/** How a navigation ended: its screen drawn (`committed`), another's drawn in its place
 * (`superseded`), cancelled before the URL moved, never committed by the history
 * (`abandoned`), stopped while it was decided or drawn (`interrupted`), or failed.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const NavigationOutcome = /*#__PURE__*/ Schema.Literals([
  "committed",
  "superseded",
  "cancelled",
  "abandoned",
  "interrupted",
  "failed",
])
export type NavigationOutcome = typeof NavigationOutcome.Type

/** A navigation ended, with its outcome and, once committed, the screen drawn.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const NavigationEnded = /*#__PURE__*/ Schema.TaggedStruct("NavigationEnded", {
  ...told,
  /** Matches the corresponding NavigationStarted event. */
  navigation: NavigationId,
  /** How the request ended, including requests that never committed. */
  outcome: NavigationOutcome,
  /** The screen drawn, by its tag (`Ready`, `Failed`, `NotFound`…), once committed. */
  screen: /*#__PURE__*/ Schema.optionalKey(Schema.String),
})

/** Why a navigation kept or replaced the mounted page.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const ScreenReason = /*#__PURE__*/ Schema.Literals([
  "initial",
  "reload",
  "route-changed",
  "scope-changed",
  "key-changed",
  "same-address",
  "path-changed",
  "layouts-changed",
  "reused",
  "loading",
  "arrived",
  "failed",
  "invalid",
  "not-found",
  "screen-changed",
])
export type ScreenReason = typeof ScreenReason.Type

/** The two sides of an actual publication. Only a Ready screen has a page key.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const ScreenIdentityRecorded = /*#__PURE__*/ Schema.TaggedStruct("ScreenIdentityRecorded", {
  ...told,
  /** Navigation that published the new screen. */
  navigation: NavigationId,
  /** Screen visible immediately before publication. */
  previousScreenId: ScreenId,
  /** Screen visible after publication. */
  screenId: ScreenId,
  /** Previously mounted route, if any. */
  previousRoute: /*#__PURE__*/ Schema.NullOr(RouteId),
  /** Route mounted after publication, if any. */
  nextRoute: /*#__PURE__*/ Schema.NullOr(RouteId),
  /** Data key of the previous ready page, otherwise null. */
  previousKey: /*#__PURE__*/ Schema.NullOr(DataKey),
  /** Data key of the next ready page, otherwise null. */
  nextKey: /*#__PURE__*/ Schema.NullOr(DataKey),
  /** Why the router kept or replaced the mounted page. */
  reason: ScreenReason,
})

/** How a load or a run ended.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const Outcome = /*#__PURE__*/ Schema.Literals(["success", "failure", "interrupted"])
export type Outcome = typeof Outcome.Type

/** A route's loader was called: the store had no answer it could give.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const LoaderStarted = /*#__PURE__*/ Schema.TaggedStruct("LoaderStarted", {
  ...told,
  /** Route whose loader started the work. */
  route: RouteId,
  /** Data key the loader is producing. */
  key: DataKey,
})

/** Structured summary of an Effect `Cause` reason (typed failure, unexpected defect, or fiber interruption).
 *
 * @since 0.1.0
 * @category Inspection
 */
export const CauseEntryKind = /*#__PURE__*/ Schema.Literals(["fail", "die", "interrupt"])
export type CauseEntryKind = typeof CauseEntryKind.Type

/** One reason of an Effect `Cause`, as a journal keeps it: its kind, the error's tag
 * when it has one, its message and its stack.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const CauseEntry = /*#__PURE__*/ Schema.Struct({
  kind: CauseEntryKind,
  tag: /*#__PURE__*/ Schema.optionalKey(Schema.String),
  message: Schema.String,
  stack: /*#__PURE__*/ Schema.optionalKey(Schema.String),
})
export type CauseEntry = typeof CauseEntry.Type

/** A wait a chaos rule added to a load (`delay` or `hold`), and how long it lasted.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const SimulatedWait = /*#__PURE__*/ Schema.Struct({
  ruleId: Schema.String,
  kind: /*#__PURE__*/ Schema.Literals(["delay", "hold"]),
  millis: Schema.Number,
})
export type SimulatedWait = typeof SimulatedWait.Type

/** A response status observed by an adapter. A failed Fetch may have no response.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const HttpStatus = /*#__PURE__*/ Schema.Int.check(/*#__PURE__*/ Schema.isBetween({ minimum: 100, maximum: 599 }))

/** A standalone HTTP observation, separate from the router's query cache.
 * Only the reporting adapter can attest to an origin response or reuse.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const HttpObservation = /*#__PURE__*/ Schema.Struct({
  /** Route associated with the observed request. */
  route: RouteId,
  /** HTTP cache the adapter observed, independent of the router store. */
  cacheLayer: /*#__PURE__*/ Schema.Literals(["browser", "proxy"]),
  /** Response status visible to the fetching client. */
  fetchStatus: HttpStatus,
  /** Status at the origin, or null when the adapter cannot observe it. */
  originStatus: /*#__PURE__*/ Schema.NullOr(HttpStatus),
  /** Whether the adapter observed new content, reused content or neither. */
  representation: /*#__PURE__*/ Schema.Literals(["new", "reused", "unobserved"]),
})
export type HttpObservation = typeof HttpObservation.Type

/** An HTTP read an adapter observed for a route, apart from the router's store.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const HttpReadRecorded = /*#__PURE__*/ Schema.TaggedStruct("HttpReadRecorded", {
  ...told,
  ...HttpObservation.fields,
})

/** Evidence supplied by a single producing read, when observed.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const ReadDetails = /*#__PURE__*/ Schema.Struct({
  /** Response status observed by the producer, when a response was available. */
  fetchStatus: /*#__PURE__*/ Schema.optionalKey(HttpStatus),
})
export type ReadDetails = typeof ReadDetails.Type

/** A route's loader ended: its outcome and duration, the time chaos rules added to
 * it, and what it answered or failed with, as JSON.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const LoaderEnded = /*#__PURE__*/ Schema.TaggedStruct("LoaderEnded", {
  ...told,
  ...ReadDetails.fields,
  /** Route whose loader finished. */
  route: RouteId,
  /** Data key requested when the loader started. */
  key: DataKey,
  /** Whether the loader succeeded, failed or was interrupted. */
  outcome: Outcome,
  /** Elapsed loader time in milliseconds, including simulated waits. */
  millis: Schema.Number,
  /** Observed portion of millis spent waiting on injected delays or holds. */
  simulatedMillis: /*#__PURE__*/ Schema.optionalKey(Schema.Number),
  /** Injected waits and the chaos rule responsible for each one. */
  simulatedWaits: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Array(SimulatedWait)),
  /** What it answered, encoded to JSON by the route's schema (or as it was, if it was
   * JSON already): what a replay answers with. Absent if it could not be encoded. */
  data: /*#__PURE__*/ Schema.optionalKey(Schema.Json),
  /** What it failed with, if that was JSON. */
  error: /*#__PURE__*/ Schema.optionalKey(Schema.Json),
  /** Structured Effect `Cause` summary when outcome is not `success`. */
  cause: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Array(CauseEntry)),
})

/** What an action's run is: pending, saved, failed, or forgotten (interrupted before it saved).
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RunStatus = /*#__PURE__*/ Schema.Literals(["pending", "done", "error", "forgotten"])
export type RunStatus = typeof RunStatus.Type

/** An action's run, each time its status changes.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const ActionRun = /*#__PURE__*/ Schema.TaggedStruct("ActionRun", {
  ...told,
  /** Correlates status changes for one submission, even when intents repeat. */
  run: RunId,
  /** Route that handles the submission. */
  route: RouteId,
  /** Name of the action selected by the submission. */
  intent: Schema.String,
  /** Address the action was submitted to. */
  href: Schema.String,
  /** Current state of this submission. */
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

/** Keys the store made old together: by name (`explicit`) or through what they were built from.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const KeysExpired = /*#__PURE__*/ Schema.TaggedStruct("KeysExpired", {
  ...told,
  /** How the store identified these entries for expiry. */
  cause: ExpiryBatch.fields.cause,
  /** Affected keys, including dependents and any explicitly requested names. */
  keys: ExpiryBatch.fields.keys,
  /** Names supplied by the caller, before expanding tags, families and dependents. */
  requested: ExpiryBatch.fields.requested,
})

/** A route joined a load already in progress. Its parents identify the
 * consumer and, when recorded by this journal, the producer.
 *
 * @since 0.3.0
 * @category Inspection
 */
export const LoadJoined = /*#__PURE__*/ Schema.TaggedStruct("LoadJoined", {
  ...told,
  /** Route waiting for another reader's in-flight load. */
  route: RouteId,
  /** Data key shared by the producer and the joining reader. */
  key: DataKey,
})

/** A route's data read was satisfied by the cache without calling its loader.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const CacheHit = /*#__PURE__*/ Schema.TaggedStruct("CacheHit", {
  ...told,
  /** Route that reused the retained answer. */
  route: RouteId,
  /** Data key of the retained answer. */
  key: DataKey,
  /** True when the answer was usable past its freshness window. */
  stale: Schema.Boolean,
  /** A reusable answer observed by a local journal, encoded through the route codec. */
  data: /*#__PURE__*/ Schema.optionalKey(Schema.Json),
  /** Contract and remaining lifetime for seeding the same first screen in memory. */
  seed: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Struct({ query: Schema.String, lifetime: Lifetime })),
})

/** A guard ran, or the server renderer reused its decision for the same request.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const GuardOutcomeKind = /*#__PURE__*/ Schema.Literals(["allow", "redirect", "refuse", "reused"])
export type GuardOutcomeKind = typeof GuardOutcomeKind.Type

/** A route's guard decided a navigation to `href`: it let it through, redirected it to
 * `target`, refused it, or a server reused its decision.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const GuardEvaluated = /*#__PURE__*/ Schema.TaggedStruct("GuardEvaluated", {
  ...told,
  /** Route whose guard made or reused the decision. */
  route: RouteId,
  /** Address being checked. */
  href: Schema.String,
  /** Decision for this route, including reuse within a server request. */
  outcome: GuardOutcomeKind,
  /** Destination supplied by a redirect. */
  target: /*#__PURE__*/ Schema.optionalKey(Schema.String),
})

/** An optimistic overlay on a cache key was applied, settled, replaced by a newer load, or failed to recompose.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const OptimisticPhase = /*#__PURE__*/ Schema.Literals(["apply", "keep", "takeBack", "replaced", "failed"])
export type OptimisticPhase = typeof OptimisticPhase.Type

/** An action's optimistic change of a store key moved to another phase.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const OptimisticUpdated = /*#__PURE__*/ Schema.TaggedStruct("OptimisticUpdated", {
  ...told,
  /** Action run responsible for the optimistic change. */
  run: RunId,
  /** Data key whose displayed value is being adjusted. */
  key: DataKey,
  /** How the optimistic change affected the displayed value. */
  phase: OptimisticPhase,
  /** Number of changes in the optimistic overlay at this observation. */
  depth: Schema.Int,
  /** Generation of the overlay on this key. */
  epoch: Schema.Int,
})

/** The client decided whether to adopt the server's shipped SSR payload for the first screen.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const HydrationDecided = /*#__PURE__*/ Schema.TaggedStruct("HydrationDecided", {
  ...told,
  /** Identifier of the server render offered to the browser. */
  render: Schema.String,
  /** Address considered for hydration. */
  href: Schema.String,
  /** Whether the browser accepted the server payload. */
  adopted: Schema.Boolean,
  /** Explanation of the adoption decision. */
  reason: Schema.String,
  /** Number of entries supplied by the server. */
  entries: Schema.Int,
  /** Number of resources marked pending in the payload. */
  pending: Schema.Int,
})

/** A layout or page Layer was opened, reused, or closed.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const ScopeAction = /*#__PURE__*/ Schema.Literals(["opened", "reused", "closed"])
export type ScopeAction = typeof ScopeAction.Type

/** A route's Layer was opened, reused or closed, with the services it gives.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const ScopeChanged = /*#__PURE__*/ Schema.TaggedStruct("ScopeChanged", {
  ...told,
  /** Route that owns the service layer. */
  route: RouteId,
  /** How the lifetime of the layer changed. */
  action: ScopeAction,
  /** Elapsed time of the scope operation in milliseconds, when measured. */
  millis: /*#__PURE__*/ Schema.optionalKey(Schema.Number),
  /** Service identifiers reported for the layer. */
  services: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Array(Schema.String)),
})

/** How a server-shipped pending resource settled on the client.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const LateEntryOutcome = /*#__PURE__*/ Schema.Literals(["arrived", "released", "expired", "omitted"])
export type LateEntryOutcome = typeof LateEntryOutcome.Type
/** Why a server left a pending resource out of its document: its answer may not be
 * stored (`no-store`), or could not be encoded (`encode`).
 *
 * @since 0.1.0
 * @category Inspection
 */
export const OmissionReason = /*#__PURE__*/ Schema.Literals(["no-store", "encode"])

/** A resource a server's render shipped as pending settled in the browser.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const LateEntrySettled = /*#__PURE__*/ Schema.TaggedStruct("LateEntrySettled", {
  ...told,
  /** Data key reserved while waiting for the server. */
  key: DataKey,
  /** Query that produced the pending resource. */
  query: Schema.String,
  /** How the browser stopped waiting for the resource. */
  outcome: LateEntryOutcome,
  /** Client-side reservation time. Never add this to the server's read time. */
  millis: Schema.Number,
  /** Elapsed read time reported by the server in milliseconds. */
  serverMillis: /*#__PURE__*/ Schema.optionalKey(Schema.Number),
  /** Why the server omitted the answer from the stream. */
  reason: /*#__PURE__*/ Schema.optionalKey(OmissionReason),
  /** True when the answer was delivered for one use without retention. */
  once: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Literal(true)),
})

/** A lazy view module finished importing for a route before screen commit.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const ModuleLoaded = /*#__PURE__*/ Schema.TaggedStruct("ModuleLoaded", {
  ...told,
  /** Route whose lazy view module was imported. */
  route: RouteId,
  /** Time spent awaiting the module import in milliseconds. */
  millis: Schema.Number,
})

/** Sub-phase between data readiness and DOM paint: schema decode, template describe, DOM patch, or ViewTransition.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RenderPhase = /*#__PURE__*/ Schema.Literals(["decode", "template", "dom-patch", "view-transition"])
export type RenderPhase = typeof RenderPhase.Type

/** A step of the router's own work between a navigation's decision and its screen,
 * timed by `RouterPhaseRecorded`.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RouterPhase = /*#__PURE__*/ Schema.Literals([
  "query",
  "ssr-seed",
  "first-screen-check",
  "resources-start",
  "views-queue",
  "views-prepare",
  "screen-prepare",
  "screen-publish",
  "screen-sync",
  "session-queue",
  "session-sync",
  "inspector-attach",
  "hydration-check",
])
export type RouterPhase = typeof RouterPhase.Type

const sampleNavigation = /*#__PURE__*/ Schema.optionalKey(NavigationId)
const sampleFiber = /*#__PURE__*/ Schema.optionalKey(Schema.Int)

/** How long a step of the router's own work took, ending at `at`.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RouterPhaseRecorded = /*#__PURE__*/ Schema.TaggedStruct("RouterPhaseRecorded", {
  ...told,
  /** Navigation associated with this phase, when known. */
  navigation: sampleNavigation,
  /** Effect fiber that observed the phase, when available. */
  fiberId: sampleFiber,
  /** Elapsed milliseconds ending at the event timestamp. Concurrent phases may overlap. */
  millis: Schema.Number,
  /** Step of navigation or publication being measured. */
  phase: RouterPhase,
  /** Additional context for this occurrence of the phase. */
  label: /*#__PURE__*/ Schema.optionalKey(Schema.String),
})

/** A resource's source is distinct from a level loader. No serialized keys or answers.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const ResourceReadRecorded = /*#__PURE__*/ Schema.TaggedStruct("ResourceReadRecorded", {
  ...told,
  /** Navigation that requested the resource, when known. */
  navigation: sampleNavigation,
  /** Effect fiber that observed the read, when available. */
  fiberId: sampleFiber,
  /** Elapsed milliseconds for this reader, including time waiting for shared work. */
  millis: Schema.Number,
  ...ReadDetails.fields,
  /** Route that declared the resource. */
  route: RouteId,
  /** Name of the resource in the route's resources record. */
  resource: Schema.String,
  /** Query name without serialized arguments. */
  query: Schema.String,
  /** How the reader obtained the result. A network read may still use the HTTP cache. */
  source: /*#__PURE__*/ Schema.Literals([
    "network",
    "cache",
    "stale-cache",
    "storage",
    "history",
    "stream",
    "ssr",
    "shared",
  ]),
  /** Whether the read succeeded, failed or was interrupted. */
  outcome: Outcome,
  /** Whether this read required revalidation. */
  forced: /*#__PURE__*/ Schema.optionalKey(Schema.Boolean),
  /** Whether the answer was eligible for storage. */
  storable: /*#__PURE__*/ Schema.optionalKey(Schema.Boolean),
  /** Whether the answer was past its freshness window. */
  stale: /*#__PURE__*/ Schema.optionalKey(Schema.Boolean),
})

/** Opt-in observations of a live channel, owned by a mounted scope.
 * The clock for a connection or a message window runs independently of
 * navigation work. No URL, frame body, or application value travels here.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const TransportRecorded = /*#__PURE__*/ Schema.TaggedStruct("TransportRecorded", {
  ...told,
  /** Route that owns the live connection. */
  route: RouteId,
  /** Mounted scope in which the channel was opened. */
  scopeId: Schema.Natural,
  /** Correlates observations across connection attempts on the same channel. */
  channelId: Schema.Natural,
  /** Protocol used by the channel. */
  transport: /*#__PURE__*/ Schema.Literals(["sse", "websocket"]),
  /** Connection attempt associated with this observation. */
  attempt: Schema.Natural,
  /** Connection state change, activity report or gap in message sequence. */
  phase: /*#__PURE__*/ Schema.Literals(["connecting", "open", "reconnecting", "closed", "activity", "gap"]),
  /** Duration of the reported interval in milliseconds. */
  elapsedMs: /*#__PURE__*/ Schema.optionalKey(Schema.Number),
  /** Messages counted during this activity interval. */
  messages: /*#__PURE__*/ Schema.optionalKey(Schema.Natural),
  /** Messages marked as replays in this interval. */
  replayed: /*#__PURE__*/ Schema.optionalKey(Schema.Natural),
  /** First sequence number in the reported activity or gap. */
  firstSequence: /*#__PURE__*/ Schema.optionalKey(Schema.Natural),
  /** Last sequence number in the reported activity or gap. */
  lastSequence: /*#__PURE__*/ Schema.optionalKey(Schema.Natural),
  /** Number of sequence positions skipped in a gap. */
  missing: /*#__PURE__*/ Schema.optionalKey(Schema.Natural),
})

/** How long a step of drawing a screen took, with what the renderer changed when it
 * counts it.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RenderPhaseRecorded = /*#__PURE__*/ Schema.TaggedStruct("RenderPhaseRecorded", {
  ...told,
  /** Step of rendering being measured. */
  phase: RenderPhase,
  /** Work identified by the renderer within the phase. */
  label: Schema.String,
  /** Elapsed time for this rendering step in milliseconds. */
  millis: Schema.Number,
  /** Outlet work is classified at draw time. Older journals only timed the pass. */
  plan: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Literals(["mount", "adopt", "update", "watch", "keep"])),
  /** Screen being drawn, when known. */
  screenId: /*#__PURE__*/ Schema.optionalKey(ScreenId),
  /** Navigation associated with this draw, when known. */
  navigation: /*#__PURE__*/ Schema.optionalKey(NavigationId),
  /** Absent for renderers without counters. Zero is a measured result. */
  patches: /*#__PURE__*/ Schema.optionalKey(Schema.Int),
  /** DOM mutation records observed during the step. */
  mutations: /*#__PURE__*/ Schema.optionalKey(Schema.Int),
  /** Changes to event listener registrations during the step. */
  listenerChanges: /*#__PURE__*/ Schema.optionalKey(Schema.Int),
  /** Changes to element references during the step. */
  refChanges: /*#__PURE__*/ Schema.optionalKey(Schema.Int),
  /** Renderer's explanation of what triggered the work. */
  cause: /*#__PURE__*/ Schema.optionalKey(Schema.String),
})

/** Any event the router writes to its journal, as a schema: what a sink decodes.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RouterEvent = /*#__PURE__*/ Schema.Union([
  NavigationStarted,
  NavigationEnded,
  LoaderStarted,
  LoaderEnded,
  ActionRun,
  KeysExpired,
  CacheHit,
  LoadJoined,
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

/** An event as a piece of the router writes it: the writer numbers and times it.
 *
 * @since 0.1.0
 * @category Inspection
 */
export type EventBody = RouterEvent extends infer E ? (E extends RouterEvent ? Omit<E, "seq" | "at"> : never) : never
