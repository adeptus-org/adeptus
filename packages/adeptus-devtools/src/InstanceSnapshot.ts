import { Schema } from "effect"

const InstanceNode = Schema.Struct({
  id: Schema.String,
  parent: Schema.optional(Schema.String),
  kind: Schema.Literals(["layout", "page", "scope", "template", "component", "stream"]),
  name: Schema.String,
  handleId: Schema.optional(Schema.String),
  services: Schema.optional(Schema.Array(Schema.String)),
  follows: Schema.optional(Schema.Array(Schema.String)),
  redraws: Schema.optional(Schema.Int),
  state: Schema.optional(Schema.Literals(["Loading", "Ready", "Failed", "Interrupted"])),
})
export type InstanceNode = typeof InstanceNode.Type

/** Names and counts only. Fetch editable values separately when a handle is selected. */
export const InstanceSnapshot = Schema.Struct({
  at: Schema.Number,
  screen: Schema.optional(Schema.String),
  nodes: Schema.Array(InstanceNode),
})
export type InstanceSnapshot = typeof InstanceSnapshot.Type
