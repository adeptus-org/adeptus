import { Schema } from "effect"

/**
 * What an adapter reports of one accepted message that carries a sequence number:
 * the number, whether it was replayed, and how many were missing just before it.
 *
 * Call message() without an argument for unsequenced messages. Only the
 * consumer knows which numbers are missing immediately before this one.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const Receipt = Schema.Struct({
  sequence: Schema.Natural,
  replayed: Schema.optionalKey(Schema.Boolean),
  missing: Schema.optionalKey(Schema.Natural),
})
export type Receipt = typeof Receipt.Type

/**
 * The hooks an adapter calls as one channel connects, opens, accepts messages and
 * closes.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface Observer {
  readonly connecting: () => void
  readonly open: () => void
  readonly message: () => void
  readonly sequenced: (receipt: Receipt) => void
  readonly closed: () => void
}
