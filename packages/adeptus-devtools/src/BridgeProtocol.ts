import { Schema } from "effect"
import { Inspector } from "@adeptus/core"

const { ChaosRule, RegionOverrideMode } = Inspector

const probe = "http://adeptus.invalid"
const sameOrigin = (href: string) => URL.parse(href, probe)?.origin === probe

/** An address within the app: a path from its root, never another origin. */
export const AppHref = Schema.String.annotate({
  description: "A path within the app, such as /users/1?tab=posts. Other origins are refused.",
}).check(
  Schema.makeFilter(
    (href: string) => (href.startsWith("/") && sameOrigin(href)) || "Expected a path within the app, such as /users/1?tab=posts",
    { expected: "a path within the app" },
  ),
)

/**
 * Typed command sent from a remote devtools surface (Vite dev bridge, CLI, AI agent,
 * or BroadcastChannel pop-out window) to a connected browser router.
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
 * metadata out of the recorded event and command schemas. */
export const BridgeFrame = Schema.Struct({
  tabId: Schema.NonEmptyString,
  payload: Schema.Unknown,
})

/** A question for one tab, answered on `BRIDGE_EVENTS.reply` with the same id. */
export const BridgeQuery = Schema.TaggedStruct("Outline", {
  id: Schema.String,
  selector: Schema.String,
  maxNodes: Schema.Int,
})
export type BridgeQuery = typeof BridgeQuery.Type

/** An outline of the page's accessible structure, one node per line. */
export const Outline = Schema.TaggedStruct("Outline", {
  href: Schema.String,
  title: Schema.String,
  outline: Schema.String,
  nodes: Schema.Int,
  truncated: Schema.Boolean,
})
export type Outline = typeof Outline.Type

/** A tab's answer to a `BridgeQuery`. */
export const BridgeReply = Schema.Struct({
  id: Schema.String,
  result: Schema.Union([Outline, Schema.TaggedStruct("Missing", { message: Schema.String })]),
})
export type BridgeReply = typeof BridgeReply.Type

/** Something the page reported as an error or warning: an uncaught error, a rejected
 * promise, or a console call. */
export const ConsoleEntry = Schema.Struct({
  at: Schema.Number,
  level: Schema.Literals(["error", "warn"]),
  source: Schema.Literals(["console", "uncaught", "rejection"]),
  message: Schema.String,
})
export type ConsoleEntry = typeof ConsoleEntry.Type

/** Where the dev server answers: the bridge's HTTP endpoints and pop-out page, and MCP. */
export const BRIDGE_PATHS = {
  devtools: "/__adeptus/devtools",
  mcp: "/__adeptus/mcp",
} as const

export const BRIDGE_EVENTS = {
  event: "adeptus:event",
  snapshot: "adeptus:snapshot",
  command: "adeptus:command",
  disconnect: "adeptus:disconnect",
  console: "adeptus:console",
  query: "adeptus:query",
  reply: "adeptus:reply",
} as const
