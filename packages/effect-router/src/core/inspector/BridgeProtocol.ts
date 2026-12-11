import { Schema } from "effect"
import { ChaosRule } from "./Chaos"

/**
 * Typed command sent from a remote devtools surface (Vite dev bridge, CLI, AI agent,
 * or BroadcastChannel pop-out window) to a connected browser router.
 */
export const BridgeCommand = Schema.Union([
  Schema.TaggedStruct("Invalidate", { keys: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Navigate", { href: Schema.String }),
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
  Schema.TaggedStruct("SetComponentProps", { handleId: Schema.String, props: Schema.Unknown }),
  Schema.TaggedStruct("ResetComponentProps", { handleId: Schema.String }),
  Schema.TaggedStruct("SetComponentFollow", { handleId: Schema.String, name: Schema.String, value: Schema.Unknown }),
  Schema.TaggedStruct("RemountRef", { handleId: Schema.String }),
  Schema.TaggedStruct("OverrideRegionState", {
    handleId: Schema.String,
    mode: Schema.Literals(["live", "loading", "error"]),
  }),
  Schema.TaggedStruct("SetTemplateData", { handleId: Schema.String, data: Schema.Unknown }),
  Schema.TaggedStruct("ResetTemplateData", { handleId: Schema.String }),
  Schema.TaggedStruct("OverrideScreenState", {
    handleId: Schema.String,
    mode: Schema.Literals(["live", "loading", "error"]),
  }),
])
export type BridgeCommand = typeof BridgeCommand.Type

export const BRIDGE_EVENTS = {
  event: "effect-router:event",
  snapshot: "effect-router:snapshot",
  command: "effect-router:command",
} as const
