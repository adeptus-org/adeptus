import { Array as Arr, Schema } from "effect"
import { RouterEvent } from "./Event"

// The events a server's render carries in its page (`ServerPayload.journal`), each
// encoded with the journal's own schema: only a journal that keeps them reads it, so a
// page that keeps none never loads it.

const encodeEvent = /*#__PURE__*/ Schema.encodeSync(RouterEvent)
const decodeEvent = /*#__PURE__*/ Schema.decodeUnknownOption(RouterEvent)

/** The events, as a page carries them. */
export const encodeShipped = (events: ReadonlyArray<RouterEvent>): ReadonlyArray<unknown> =>
  events.map((event) => encodeEvent(event))

/** The events a page carried, each decoded: one that does not decode is left out.
 *
 * @since 0.2.0
 * @category Inspection
 */
export const decodeShipped = (encoded: ReadonlyArray<unknown>): ReadonlyArray<RouterEvent> =>
  Arr.getSomes(encoded.map((event) => decodeEvent(event)))
