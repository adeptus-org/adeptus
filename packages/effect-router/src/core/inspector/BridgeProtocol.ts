import { Schema } from "effect"
import { ChaosRule } from "./Chaos"

/**
 * Typed command sent from the Vite dev bridge (CLI, test runner, or AI agent) to a
 * connected browser router over HMR WebSocket.
 */
export const BridgeCommand = Schema.Union([
  Schema.TaggedStruct("Invalidate", { keys: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Navigate", { href: Schema.String }),
  Schema.TaggedStruct("Reload", {}),
  Schema.TaggedStruct("SetChaosRule", { rule: ChaosRule }),
  Schema.TaggedStruct("RemoveChaosRule", { id: Schema.String }),
  Schema.TaggedStruct("ClearChaosRules", {}),
  Schema.TaggedStruct("ReleaseHeld", { id: Schema.String }),
  Schema.TaggedStruct("ReleaseAllHeld", {}),
  Schema.TaggedStruct("RequestSnapshot", {}),
])
export type BridgeCommand = typeof BridgeCommand.Type

export const BRIDGE_EVENTS = {
  event: "effect-router:event",
  snapshot: "effect-router:snapshot",
  command: "effect-router:command",
} as const
