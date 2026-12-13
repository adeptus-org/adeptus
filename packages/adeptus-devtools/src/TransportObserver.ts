import { Schema } from "effect"

/** Call message() without an argument for unsequenced messages. Only the
 * consumer knows which numbers are missing immediately before this one. */
export const Receipt = Schema.Struct({
  sequence: Schema.Natural,
  replayed: Schema.optionalKey(Schema.Boolean),
  missing: Schema.optionalKey(Schema.Natural),
})
export type Receipt = typeof Receipt.Type

export interface Observer {
  readonly connecting: () => void
  readonly open: () => void
  readonly message: () => void
  readonly sequenced: (receipt: Receipt) => void
  readonly closed: () => void
}
