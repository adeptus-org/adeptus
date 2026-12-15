import { constVoid } from "effect/Function"
import type { Observer } from "./TransportObserver"

/**
 * Channel hooks for builds without an inspector: each one does nothing.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const noopTransport: Observer = {
  connecting: constVoid,
  open: constVoid,
  message: constVoid,
  sequenced: constVoid,
  closed: constVoid,
}
