import { Effect, MutableRef } from "effect"
import { constVoid } from "effect/Function"
import type { Following } from "./Description"

/** A component's local state as one draw sees it: its `value`, and `set` and `update`,
 * which change it and draw the component again.
 *
 * The snapshot belongs to this draw. Updates read the current value when run.
 *
 * @since 0.1.0
 * @category Components
 */
export interface LocalState<A> {
  readonly value: A
  readonly set: (value: A) => Effect.Effect<void>
  readonly update: (change: (current: A) => A) => Effect.Effect<void>
}

/** A single owner can only have one mounted listener. LiveElements batches redraws
 * with service changes and removes the listener on retirement. No stream per field. */
const makeCell = <A>(initial: A) => {
  const value = MutableRef.make(initial)
  let notify: () => void = constVoid
  const follow: Following = (_, changed, until) => {
    notify = changed
    until.addEventListener(
      "abort",
      () => {
        if (notify === changed) notify = constVoid
      },
      { once: true },
    )
  }
  const update = (change: (current: A) => A) =>
    Effect.sync(() => {
      const next = change(value.current)
      if (!Object.is(value.current, next)) {
        MutableRef.set(value, next)
        notify()
      }
    })
  const set = (next: A) => update(() => next)
  return {
    follow,
    /** Draws the component again with the state it has. */
    redraw: () => notify(),
    snapshot: (): LocalState<A> => ({ value: value.current, set, update }),
  }
}

/** The definition keeps the type. Only a mounted occurrence holds its opaque token.
 * Abandoned drawings, server requests and retired mounts own no global registry. The
 * props of the first drawing initialize it: later ones reach the draw alone. */
export const localCells = <A, P>(init: (props: P) => A) => {
  const cells = new WeakMap<object, ReturnType<typeof makeCell<A>>>()
  return (token: object, props: P) => {
    const cell = cells.get(token) ?? makeCell(init(props))
    cells.set(token, cell)
    return cell
  }
}
