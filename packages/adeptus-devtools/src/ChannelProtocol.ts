/**
 * The messages app tabs and pop-out DevTools windows of one origin exchange over a
 * `BroadcastChannel`, and what a pick on the page reports.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { Schema } from "effect"
import { Inspector, Journal } from "@adeptus/core"
import { BridgeCommand } from "./BridgeProtocol"
import { InstanceSnapshot } from "./InstanceSnapshot"
import { RedactionRule } from "./ReproPack"

const { RegionOverrideMode, RouterInspectionSnapshot, StateDiffEntry } = Inspector
const { RouterEvent } = Journal
const destination = { tabId: Schema.String, popoutId: Schema.String }

/**
 * Default BroadcastChannel name shared by same-origin app tabs and pop-out devtools.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const DEFAULT_CHANNEL_NAME = "adeptus:devtools"

/**
 * Live presence metadata advertised by each app tab on the BroadcastChannel.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const TabSummary = Schema.Struct({
  tabId: Schema.String,
  title: Schema.String,
  href: Schema.String,
  origin: Schema.String,
  focused: Schema.Boolean,
  failures: Schema.Int,
  heldCount: Schema.Int,
  eventCount: Schema.Int,
  lastSeen: Schema.Number,
  // Older peers only advertised presence. A tool can also close in the app.
  inspectionTools: Schema.optionalKey(Schema.Struct({ picking: Schema.Boolean, xray: Schema.Boolean })),
  /** The app's own redaction patterns: a pop-out applies them to the packs it saves. */
  redact: Schema.optionalKey(Schema.Array(RedactionRule)),
})
export type TabSummary = typeof TabSummary.Type

/**
 * Live inspection snapshot of a mounted `Page.component` ancestor of the picked element.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const PickedComponentInfo = Schema.Struct({
  handleId: Schema.String,
  identity: Schema.optionalKey(
    Schema.Struct({
      kind: Schema.Literals(["key", "position"]),
      value: Schema.String,
      local: Schema.Boolean,
    }),
  ),
  uses: Schema.Array(Schema.String),
  props: Schema.Unknown,
  originalProps: Schema.optionalKey(Schema.Unknown),
  hasPropOverride: Schema.Boolean,
  follows: Schema.Record(Schema.String, Schema.Unknown),
})
export type PickedComponentInfo = typeof PickedComponentInfo.Type

/**
 * Live inspection snapshot of a mounted `Page.ref` attached to (or enclosing) the picked element.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const PickedRefInfo = Schema.Struct({
  handleId: Schema.String,
  capture: Schema.Unknown,
  active: Schema.Boolean,
})
export type PickedRefInfo = typeof PickedRefInfo.Type

/**
 * Live inspection snapshot of a mounted `ui.stream` region enclosing the picked element.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const PickedRegionInfo = Schema.Struct({
  handleId: Schema.String,
  regionId: Schema.String,
  name: Schema.String,
  realState: Schema.Literals(["Loading", "Ready", "Failed"]),
  override: RegionOverrideMode,
  hidden: Schema.optionalKey(Schema.Boolean),
})
export type PickedRegionInfo = typeof PickedRegionInfo.Type

/**
 * Live inspection snapshot of a mounted `Page.template` (layout or page) enclosing the picked element.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const PickedTemplateInfo = Schema.Struct({
  handleId: Schema.String,
  routeId: Schema.String,
  data: Schema.Unknown,
  originalData: Schema.optionalKey(Schema.Unknown),
  hasDataOverride: Schema.Boolean,
  params: Schema.Unknown,
  search: Schema.Unknown,
})
export type PickedTemplateInfo = typeof PickedTemplateInfo.Type

/**
 * Live inspection snapshot of the mounted `Outlet` screen state for instant Loading / Error overrides.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const PickedScreenInfo = Schema.Struct({
  handleId: Schema.String,
  routeId: Schema.NullOr(Schema.String),
  realScreen: Schema.String,
  override: RegionOverrideMode,
})
export type PickedScreenInfo = typeof PickedScreenInfo.Type

/**
 * Source metadata (query, cache freshness, timing, services) for one route level in the ancestor tree.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const PickedLevelSource = Schema.Struct({
  routeId: Schema.String,
  levelKind: Schema.Literals(["layout", "page"]),
  key: Schema.String,
  guarded: Schema.Boolean,
  serviceKeys: Schema.Array(Schema.String),
  stale: Schema.optionalKey(Schema.Boolean),
  freshLeftMillis: Schema.optionalKey(Schema.Number),
  builtFrom: Schema.Array(Schema.String),
  dependents: Schema.Array(Schema.String),
  lastLoadMillis: Schema.optionalKey(Schema.Number),
  lastLoadOrigin: Schema.optionalKey(Schema.Literals(["server", "client"])),
  lastLoadSeq: Schema.optionalKey(Schema.Int),
  blockedCommit: Schema.optionalKey(Schema.Boolean),
})
export type PickedLevelSource = typeof PickedLevelSource.Type

/**
 * One node in the outer-to-inner ancestor tree shown at the top of the Element X-Ray inspector.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const PickedAncestor = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["layout", "page", "template", "component", "stream"]),
  label: Schema.String,
  hint: Schema.optionalKey(Schema.String),
  /** True only when this ancestor is the active route page that owns the route-level `view` (Loading/Error/Live). */
  ownsScreen: Schema.Boolean,
  source: Schema.optionalKey(PickedLevelSource),
  template: Schema.optionalKey(PickedTemplateInfo),
  component: Schema.optionalKey(PickedComponentInfo),
  /** Stream regions directly owned by this ancestor (empty for static components/layouts without `ui.stream`). */
  regions: Schema.Array(PickedRegionInfo),
})
export type PickedAncestor = typeof PickedAncestor.Type

/**
 * X-Ray metadata for a DOM element picked on the app page: which route/layout rendered
 * it, what cache key & query back it, how long it took (SSR or client), whether it
 * blocked `when-ready` or arrived after commit, plus the full outer-to-inner ancestor
 * tree (`ancestors`) and live `Page.template`, `Page.component`, `Page.ref`, `ui.stream`
 * regions, and `Outlet` screen controls.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const PickedElementInfo = Schema.Struct({
  selector: Schema.String,
  /** Target of a new pick or instance reveal. Omitted on edits to retain the inspector's current ancestor. */
  focusId: Schema.optionalKey(Schema.String),
  tagName: Schema.String,
  routeId: Schema.String,
  levelKind: Schema.Literals(["layout", "page"]),
  key: Schema.String,
  guarded: Schema.Boolean,
  serviceKeys: Schema.Array(Schema.String),
  stale: Schema.optionalKey(Schema.Boolean),
  freshLeftMillis: Schema.optionalKey(Schema.Number),
  builtFrom: Schema.Array(Schema.String),
  dependents: Schema.Array(Schema.String),
  lastLoadMillis: Schema.optionalKey(Schema.Number),
  lastLoadOrigin: Schema.optionalKey(Schema.Literals(["server", "client"])),
  lastLoadSeq: Schema.optionalKey(Schema.Int),
  blockedCommit: Schema.optionalKey(Schema.Boolean),
  template: Schema.optionalKey(PickedTemplateInfo),
  component: Schema.optionalKey(PickedComponentInfo),
  ref: Schema.optionalKey(PickedRefInfo),
  region: Schema.optionalKey(PickedRegionInfo),
  regions: Schema.optionalKey(Schema.Array(PickedRegionInfo)),
  screen: Schema.optionalKey(PickedScreenInfo),
  ancestors: Schema.optionalKey(Schema.Array(PickedAncestor)),
})
export type PickedElementInfo = typeof PickedElementInfo.Type

/**
 * What a panel asks the app to do with the outline of a picked element's ancestor: show
 * it, scroll it into view, or clear it.
 *
 * Transient inspector traffic. Only the app has access to a mount's live element.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const HighlightRequest = Schema.Union([
  Schema.TaggedStruct("Show", { handleId: Schema.String, preview: Schema.Boolean }),
  Schema.TaggedStruct("ScrollIntoView", { handleId: Schema.String }),
  Schema.TaggedStruct("Clear", {}),
])
export type HighlightRequest = typeof HighlightRequest.Type
/**
 * Where a highlighted ancestor is against the app's window: drawn (`visible`), scrolled
 * past (`above`, `below`), out of the visible area (`outside`), or without a box to draw
 * (`unavailable`).
 *
 * @since 0.1.0
 * @category DevTools
 */
export const HighlightStatus = Schema.Literals(["visible", "above", "below", "outside", "unavailable"])
export type HighlightStatus = typeof HighlightStatus.Type

/**
 * Typed wire protocol over BroadcastChannel between app tabs and pop-out devtools windows.
 * Every message is a Schema.TaggedStruct so encoding/decoding across windows is strict.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const ChannelMessage = Schema.Union([
  /** Pop-out asks all open app tabs to announce themselves. */
  Schema.TaggedStruct("Discover", { popoutId: Schema.String }),
  /** App tab announces its current presence (boot, focus, navigation, or reply to Discover). */
  Schema.TaggedStruct("Hello", { tab: TabSummary }),
  /** App tab notifies pop-outs that it is closing or reloading. */
  Schema.TaggedStruct("Bye", { tabId: Schema.String }),
  /** Pop-out claims a tab so the app tab collapses its inline drawer to an "In another tab" pill. */
  Schema.TaggedStruct("PopoutClaim", destination),
  /** Pop-out releases a tab (on close, tab switch, or user clicking "dock back"). */
  Schema.TaggedStruct("PopoutRelease", destination),
  /** App tab requests the pop-out to close/dock back. */
  Schema.TaggedStruct("DockBack", { tabId: Schema.String }),
  /** Pop-out asks a tab for its buffered journal events and current snapshot. */
  Schema.TaggedStruct("RequestHistory", destination),
  /** App tab replies with its kept events and current snapshot. */
  Schema.TaggedStruct("History", {
    tabId: Schema.String,
    events: Schema.Array(RouterEvent),
    snapshot: Schema.NullOr(RouterInspectionSnapshot),
  }),
  /** Real-time journal event emitted by an app tab. */
  Schema.TaggedStruct("Event", { tabId: Schema.String, event: RouterEvent }),
  /** Real-time router inspection snapshot emitted by an app tab. */
  Schema.TaggedStruct("Snapshot", { tabId: Schema.String, snapshot: RouterInspectionSnapshot }),
  /** Live instance trees are requested on demand, isolated by tab and pop-out. */
  Schema.TaggedStruct("InstanceRequest", destination),
  Schema.TaggedStruct("InstanceResponse", { ...destination, snapshot: Schema.NullOr(InstanceSnapshot) }),
  Schema.TaggedStruct("RevealInstance", { tabId: Schema.String, handleId: Schema.String }),
  Schema.TaggedStruct("HighlightAncestor", { ...destination, request: HighlightRequest }),
  Schema.TaggedStruct("AncestorVisibility", { ...destination, handleId: Schema.String, status: HighlightStatus }),
  /** Pop-out requests a state diff between two sequence numbers on a tab. */
  Schema.TaggedStruct("DiffRequest", {
    popoutId: Schema.String,
    tabId: Schema.String,
    requestId: Schema.String,
    fromSeq: Schema.Int,
    toSeq: Schema.Int,
  }),
  Schema.TaggedStruct("DiffResponse", {
    tabId: Schema.String,
    requestId: Schema.String,
    diffs: Schema.Array(StateDiffEntry),
  }),
  /** Pop-out requests an invalidation cascade simulation on a tab. */
  Schema.TaggedStruct("SimulateRequest", {
    popoutId: Schema.String,
    tabId: Schema.String,
    requestId: Schema.String,
    keys: Schema.Array(Schema.String),
  }),
  Schema.TaggedStruct("SimulateResponse", {
    tabId: Schema.String,
    requestId: Schema.String,
    impacted: Schema.Array(Schema.String),
  }),
  /** Pop-out sends a typed command (Navigate, Back, Forward, Reload, Travel, Resume, Chaos, Invalidate, StartPick, StopPick) to a tab. */
  Schema.TaggedStruct("Command", { tabId: Schema.String, command: BridgeCommand }),
  /** App tab notifies pop-out(s) that the user picked an element on the page. */
  Schema.TaggedStruct("ElementPicked", { tabId: Schema.String, info: PickedElementInfo }),
])
export type ChannelMessage = typeof ChannelMessage.Type
