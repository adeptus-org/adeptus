import { Boolean as Bool, Effect } from "effect"
import { constVoid } from "effect/Function"
import { aborted } from "../../core/effect/signals"

/**
 * How long something of a view lasts: until its view leaves the screen, or the element
 * it was handed to does, or a signal of whoever asked for it aborts. Whichever goes
 * first.
 */
export interface Lifetime {
  /** Does it only while none of its signals has aborted. */
  readonly while: (act: () => void) => void
  /** False once it has ended: asked by an Effect that started while it lasted. */
  readonly lasts: () => boolean
  /** Calls `stop` if it ends before its view does. A view that leaves drops all it
   * listens to at once, so nothing waits for the view's own signal. */
  readonly onEnd: (stop: () => void) => void
  /** Ends when it does: what an Effect of the view's is raced against. */
  readonly ended: Effect.Effect<void>
  /** Aborts when any of this lifetime's signals aborts. */
  readonly signal: AbortSignal
}

export const lifetime = (view: AbortSignal, shorter: ReadonlyArray<AbortSignal>): Lifetime => {
  const all = [view, ...shorter.filter((one) => one !== view)]
  const lasts = () => all.every((one) => !one.aborted)
  return {
    lasts,
    while: (act) => Bool.match(lasts(), { onTrue: act, onFalse: constVoid }),
    onEnd: (stop) => {
      // Dropped with the view: a signal that outlives it keeps no listener of its.
      for (const one of all.slice(1)) one.addEventListener("abort", stop, { once: true, signal: view })
    },
    ended: Effect.raceAllFirst(all.map(aborted)),
    signal: all.length === 1 ? view : AbortSignal.any(all),
  }
}
