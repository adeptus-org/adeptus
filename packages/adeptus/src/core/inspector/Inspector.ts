import { Context, Effect, Schema } from "effect"
import type { Scope } from "effect"
import { NavigationId } from "../Ids"
import { OriginPhase } from "../router/screen/State"
import { ChaosRule, HeldCall } from "./Chaos"
import type { ChaosController } from "./Chaos"
import type { Timing } from "./RouterTiming"
import type { inspection as Inspection } from "./Inspection"

/** Preview modes shared by the template renderer and custom inspectors.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RegionOverrideMode = /*#__PURE__*/ Schema.Literals(["live", "loading", "error"])
export type RegionOverrideMode = typeof RegionOverrideMode.Type

/** Snapshot of one entry in the router's cache, with its dependency graph edges.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const CacheEntryInfo = /*#__PURE__*/ Schema.Struct({
  key: Schema.String,
  stale: Schema.Boolean,
  freshLeftMillis: Schema.Number,
  usableLeftMillis: /*#__PURE__*/ Schema.NullOr(Schema.Number),
  builtFrom: /*#__PURE__*/ Schema.Array(Schema.String),
  dependents: /*#__PURE__*/ Schema.Array(Schema.String),
  families: /*#__PURE__*/ Schema.Array(Schema.String),
  retained: Schema.Boolean,
  version: Schema.String,
})
export type CacheEntryInfo = typeof CacheEntryInfo.Type

/** Snapshot of one active optimistic overlay stack on a cache key.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const OptimisticOverlayInfo = /*#__PURE__*/ Schema.Struct({
  key: Schema.String,
  epoch: Schema.Int,
  depth: Schema.Int,
  runs: /*#__PURE__*/ Schema.Array(/*#__PURE__*/ Schema.Struct({ id: Schema.Number, kept: Schema.Boolean })),
  base: /*#__PURE__*/ Schema.optionalKey(Schema.Json),
  shown: /*#__PURE__*/ Schema.optionalKey(Schema.Json),
})
export type OptimisticOverlayInfo = typeof OptimisticOverlayInfo.Type

/** Snapshot of one active level (layout or page) in the current route branch.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RouteLevelInfo = /*#__PURE__*/ Schema.Struct({
  routeId: Schema.String,
  kind: /*#__PURE__*/ Schema.Literals(["layout", "page"]),
  key: Schema.String,
  guarded: Schema.Boolean,
  scoped: Schema.Boolean,
  serviceKeys: /*#__PURE__*/ Schema.Array(Schema.String),
})
export type RouteLevelInfo = typeof RouteLevelInfo.Type

/** Summary of one route registered in the router tree (for Lab rule picker).
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RouteEntryInfo = /*#__PURE__*/ Schema.Struct({
  id: Schema.String,
  path: Schema.String,
})
export type RouteEntryInfo = typeof RouteEntryInfo.Type

/** The navigation under way that the screen has not taken yet: its data is loading
 * and the URL has not moved.
 *
 * @since 0.2.0
 * @category Inspection
 */
export const PendingNavigationInfo = /*#__PURE__*/ Schema.Struct({
  id: NavigationId,
  href: Schema.String,
  key: /*#__PURE__*/ Schema.NullOr(Schema.String),
})
export type PendingNavigationInfo = typeof PendingNavigationInfo.Type

/** The navigation under way as seen from where it started, by its phase, with why it
 * failed there (the error's tag and message) when it did.
 *
 * @since 0.2.0
 * @category Inspection
 */
export const OriginInfo = /*#__PURE__*/ Schema.Struct({
  id: NavigationId,
  phase: OriginPhase,
  href: Schema.String,
  key: /*#__PURE__*/ Schema.NullOr(Schema.String),
  error: /*#__PURE__*/ Schema.NullOr(/*#__PURE__*/ Schema.Struct({ _tag: Schema.String, message: Schema.String })),
})
export type OriginInfo = typeof OriginInfo.Type

/** Point-in-time inspection snapshot of a live router: routes, cache graph, optimistic overlays, and chaos state.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RouterInspectionSnapshot = /*#__PURE__*/ Schema.Struct({
  href: Schema.String,
  screen: Schema.String,
  /** The navigation loading behind the screen, if any. */
  pending: /*#__PURE__*/ Schema.NullOr(PendingNavigationInfo),
  /** The navigation under way from where it started, if any. */
  origin: /*#__PURE__*/ Schema.NullOr(OriginInfo),
  levels: /*#__PURE__*/ Schema.Array(RouteLevelInfo),
  routes: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Array(RouteEntryInfo)),
  cache: /*#__PURE__*/ Schema.Array(CacheEntryInfo),
  optimistic: /*#__PURE__*/ Schema.Array(OptimisticOverlayInfo),
  held: /*#__PURE__*/ Schema.Array(HeldCall),
  rules: /*#__PURE__*/ Schema.Array(ChaosRule),
})
export type RouterInspectionSnapshot = typeof RouterInspectionSnapshot.Type

/** One field difference between two router states (used by time-travel diffing).
 *
 * @since 0.1.0
 * @category Inspection
 */
export const StateDiffEntry = /*#__PURE__*/ Schema.Struct({
  path: Schema.String,
  before: /*#__PURE__*/ Schema.optionalKey(Schema.Json),
  after: /*#__PURE__*/ Schema.optionalKey(Schema.Json),
})
export type StateDiffEntry = typeof StateDiffEntry.Type

/**
 * What a tool outside the router may ask of it: the way in, where the journal
 * (`RouterJournal`) is the way out. Each router made under an inspector hands it its
 * handle, for as long as the router lasts. The default inspector takes none, and a
 * router made without one hands nothing.
 *
 * The handle is the router's own operations, no new ones: a tool asks what the app
 * could, so what it asks shows in the journal as the app's own would.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface RouterHandle {
  /** Makes these keys old, as a query's `invalidate` does: what the screen shows of
   * them loads again behind it. */
  readonly invalidate: (keys: ReadonlyArray<string>) => Effect.Effect<void>
  readonly navigate: (href: string) => Effect.Effect<void>
  readonly back?: Effect.Effect<void> | undefined
  readonly forward?: Effect.Effect<void> | undefined
  /** Loads the screen again from the network. */
  readonly reload: Effect.Effect<void>
  /** Read-only snapshot of active routes, scopes, cache dependency graph, optimistic overlays, and chaos rules. */
  readonly inspect?: Effect.Effect<RouterInspectionSnapshot> | undefined
  /** Simulates which cache keys would expire in cascade if `keys` were invalidated. */
  readonly simulateInvalidate?: ((keys: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>>) | undefined
  /** Diffs the recorded router state between two journal sequence numbers. */
  readonly diffAt?: ((fromSeq: number, toSeq: number) => ReadonlyArray<StateDiffEntry>) | undefined
  /** Live Chaos & Concurrency Lab controller attached to this router. */
  readonly chaos?: ChaosController | undefined
}

/**
 * What draws a router's screen as it was: given by whatever draws it (the web's
 * outlet), not by the router, which draws nothing. Painting is a scope: the screen as
 * it was is shown until it closes, and the live one again after.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface RouterPainter {
  /** Shows the screen as it was once the journal's event `seq` was written. */
  readonly paint: (seq: number) => Effect.Effect<void, never, Scope.Scope>
}

/** What watches the routers made under it (devtools): whether it is on, the clocks
 * and the inspection it lends them, and how it takes each router's handle and what
 * draws its past screens.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface RouterInspector {
  readonly enabled: boolean
  /** The optional DevTools layer supplies the clocks and recording adapters. */
  readonly measurements?: Effect.Effect<Timing>
  /** And how a router is read for it (`Inspector.inspection`): its past states and the
   * handle it attaches. Without it a router attaches nothing. */
  readonly inspection?: typeof Inspection
  /** Takes a router's handle until the scope closes. */
  readonly attach: (handle: RouterHandle) => Effect.Effect<void, never, Scope.Scope>
  /** Takes what draws a router's past screens until the scope closes. */
  readonly attachPainter: (painter: RouterPainter) => Effect.Effect<void, never, Scope.Scope>
}

/** The inspector that watches nothing: off, and attaches nothing.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const noop: RouterInspector = { enabled: false, attach: () => Effect.void, attachPainter: () => Effect.void }

/** The inspector the routers made under it hand themselves to: `noop` unless a Layer
 * provides another.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const RouterInspector = /*#__PURE__*/ Context.Reference<RouterInspector>("adeptus/RouterInspector", {
  defaultValue: () => noop,
})
