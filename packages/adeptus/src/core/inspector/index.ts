/**
 * The way into a router for a tool (devtools): the inspector that takes each router's
 * handle, the snapshots it reads of it, and the chaos rules that slow, hold or fail its
 * loaders and actions.
 *
 * @since 0.1.0
 * @category Inspection
 */

export {
  CacheEntryInfo,
  OptimisticOverlayInfo,
  OriginInfo,
  PendingNavigationInfo,
  RegionOverrideMode,
  RouteEntryInfo,
  RouteLevelInfo,
  RouterInspectionSnapshot,
  RouterInspector,
  StateDiffEntry,
  noop,
} from "./Inspector"
export type { RouterHandle, RouterPainter } from "./Inspector"
export {
  ChaosError,
  ChaosRule,
  ChaosTarget,
  HeldCall,
  RouterChaos,
  layer as chaosLayer,
  make as makeChaos,
  noop as noopChaos,
} from "./Chaos"
export type { ChaosController } from "./Chaos"
export { measurements } from "./Measurements"
export { inspection } from "./Inspection"
