/**
 * The messages between a browser tab and the Vite dev server: the commands a tab
 * runs, the questions it answers, and the HMR event names and HTTP paths they use.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { Schema } from "effect"
import { Inspector } from "@adeptus/core"

const { ChaosRule, RegionOverrideMode } = Inspector

const probe = "http://adeptus.invalid"
const sameOrigin = (href: string) => URL.parse(href, probe)?.origin === probe

/**
 * An address within the app: a path from its root, never another origin.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const AppHref = Schema.String.annotate({
  description: "A path within the app, such as /users/1?tab=posts. Other origins are refused.",
}).check(
  Schema.makeFilter(
    (href: string) =>
      (href.startsWith("/") && sameOrigin(href)) || "Expected a path within the app, such as /users/1?tab=posts",
    { expected: "a path within the app" },
  ),
)

/**
 * Typed command sent from a remote devtools surface (Vite dev bridge, CLI, AI agent,
 * or BroadcastChannel pop-out window) to a connected browser router.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const BridgeCommand = Schema.Union([
  Schema.TaggedStruct("Invalidate", { keys: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Navigate", { href: AppHref }),
  Schema.TaggedStruct("Back", {}),
  Schema.TaggedStruct("Forward", {}),
  Schema.TaggedStruct("Reload", {}),
  Schema.TaggedStruct("Travel", { seq: Schema.Int }),
  Schema.TaggedStruct("Resume", {}),
  Schema.TaggedStruct("SetChaosRule", { rule: ChaosRule }),
  Schema.TaggedStruct("RemoveChaosRule", { id: Schema.String }),
  Schema.TaggedStruct("ClearChaosRules", {}),
  Schema.TaggedStruct("ReleaseHeld", { id: Schema.String }),
  Schema.TaggedStruct("ReleaseAllHeld", {}),
  Schema.TaggedStruct("RequestSnapshot", {}),
  Schema.TaggedStruct("StartPick", {}),
  Schema.TaggedStruct("StopPick", {}),
  Schema.TaggedStruct("StartXray", {}),
  Schema.TaggedStruct("StopXray", {}),
  Schema.TaggedStruct("SetComponentProps", { handleId: Schema.String, props: Schema.Unknown }),
  Schema.TaggedStruct("ResetComponentProps", { handleId: Schema.String }),
  Schema.TaggedStruct("SetComponentFollow", { handleId: Schema.String, name: Schema.String, value: Schema.Unknown }),
  Schema.TaggedStruct("RemountRef", { handleId: Schema.String }),
  Schema.TaggedStruct("OverrideRegionState", {
    handleId: Schema.String,
    mode: RegionOverrideMode,
  }),
  Schema.TaggedStruct("SetTemplateData", { handleId: Schema.String, data: Schema.Unknown }),
  Schema.TaggedStruct("ResetTemplateData", { handleId: Schema.String }),
  Schema.TaggedStruct("OverrideScreenState", {
    handleId: Schema.String,
    mode: RegionOverrideMode,
  }),
])
export type BridgeCommand = typeof BridgeCommand.Type

/** One HMR connection may carry more than one Devtools layer. Keep routing
 * metadata out of the recorded event and command schemas.
 *
 * A frame wraps one payload with the id of the tab it comes from or goes to.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const BridgeFrame = Schema.Struct({
  tabId: Schema.NonEmptyString,
  streamId: Schema.optionalKey(Schema.String.check(Schema.isUUID(4))),
  payload: Schema.Unknown,
})

/**
 * A question for one tab, answered on `BRIDGE_EVENTS.reply` with the same id.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const BridgeQuery = Schema.TaggedStruct("Outline", {
  id: Schema.String,
  selector: Schema.String,
  maxNodes: Schema.Int,
})
export type BridgeQuery = typeof BridgeQuery.Type

/**
 * An outline of the page's accessible structure, one node per line.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const Outline = Schema.TaggedStruct("Outline", {
  href: Schema.String,
  title: Schema.String,
  outline: Schema.String,
  nodes: Schema.Int,
  truncated: Schema.Boolean,
})
export type Outline = typeof Outline.Type

/**
 * A tab's answer to a `BridgeQuery`.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const BridgeReply = Schema.Struct({
  id: Schema.String,
  result: Schema.Union([Outline, Schema.TaggedStruct("Missing", { message: Schema.String })]),
})
export type BridgeReply = typeof BridgeReply.Type

/** Something the page reported as an error or warning: an uncaught error, a rejected
 * promise, or a console call.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const ConsoleEntry = Schema.Struct({
  at: Schema.Number,
  level: Schema.Literals(["error", "warn"]),
  source: Schema.Literals(["console", "uncaught", "rejection"]),
  message: Schema.String,
})
export type ConsoleEntry = typeof ConsoleEntry.Type

/**
 * A navigation that waited for its page while nothing on screen showed it. The dev
 * server prints it in its terminal.
 *
 * @since 0.9.0
 * @category DevTools
 */
export const SilentLoad = Schema.Struct({
  /** An address as a URL writes it: nothing a terminal would take as a command. */
  href: Schema.String.check(Schema.isPattern(/^[\x21-\x7e]+$/)),
})
export type SilentLoad = typeof SilentLoad.Type

/**
 * Where the dev server answers: the bridge's HTTP endpoints and pop-out page, and MCP.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const BRIDGE_PATHS = {
  /**
   * The base path of the bridge's HTTP endpoints, its pop-out page and its headless runs.
   *
   * @since 0.2.0
   * @category DevTools
   */
  devtools: "/__adeptus/devtools",
  /**
   * The path of the Streamable HTTP MCP endpoint.
   *
   * @since 0.2.0
   * @category DevTools
   */
  mcp: "/__adeptus/mcp",
} as const

/**
 * The names of the Vite HMR events a tab and the dev server exchange.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const BRIDGE_EVENTS = {
  /**
   * A tab sends one journal event.
   *
   * @since 0.1.0
   * @category DevTools
   */
  event: "adeptus:event",
  /**
   * A tab sends its latest router inspection snapshot.
   *
   * @since 0.1.0
   * @category DevTools
   */
  snapshot: "adeptus:snapshot",
  /**
   * The dev server sends a `BridgeCommand` to a tab.
   *
   * @since 0.1.0
   * @category DevTools
   */
  command: "adeptus:command",
  /**
   * A tab says its session ended.
   *
   * @since 0.1.0
   * @category DevTools
   */
  disconnect: "adeptus:disconnect",
  /**
   * A tab sends a `ConsoleEntry`: an error or warning on its page.
   *
   * @since 0.2.0
   * @category DevTools
   */
  console: "adeptus:console",
  /**
   * The dev server sends a `BridgeQuery` to a tab.
   *
   * @since 0.2.0
   * @category DevTools
   */
  query: "adeptus:query",
  /**
   * A tab sends its `BridgeReply` to a query.
   *
   * @since 0.2.0
   * @category DevTools
   */
  reply: "adeptus:reply",
  /**
   * A tab sends a `SilentLoad`: a page whose load shows nothing on screen.
   *
   * @since 0.9.0
   * @category DevTools
   */
  silentLoad: "adeptus:silent-load",
} as const
