import { Context, Effect, HashMap, Option, Ref } from "effect"
import type { DataKey, RunId } from "../../Ids"
import * as Wiring from "../../effect/Wiring"

// The optimistic changes of the actions in flight, shown over the data on screen, as
// `useOptimistic` does: the store never holds them. What a part shows while changes
// are made over its key is what it showed before the first of them, with each change
// over it in the order it was made: on every part of the screen showing that key, and
// on a screen drawn meanwhile with that same data. A change kept stays shown until a
// load replaces it; one taken back leaves the others shown over that same base. A load
// that reaches the part meanwhile is newer than all of them, and none is shown over it.

/** One action's change over a key: pending, or kept once the action saved. */
export interface Change {
  readonly id: RunId
  readonly change: (data: unknown) => unknown
  readonly kept: boolean
}

/** A key's changes over what its parts showed before the first, and what they make. */
export interface Overlay {
  readonly base: unknown
  readonly changes: ReadonlyArray<Change>
  readonly shown: unknown
  /** How many loads had reached the key when it was made: one more, and it is over. */
  readonly epoch: number
}

/** The overlays of a router, by key, and how many loads have reached each key: what
 * the screen's own reads consult, apart from what changes them. */
export interface Overlays {
  readonly overlays: Ref.Ref<HashMap.HashMap<DataKey, Overlay>>
  readonly epochs: Ref.Ref<HashMap.HashMap<DataKey, number>>
}

export const overlays: Effect.Effect<Overlays> = /*#__PURE__*/ Effect.all({
  overlays: /*#__PURE__*/ Ref.make(/*#__PURE__*/ HashMap.empty<DataKey, Overlay>()),
  epochs: /*#__PURE__*/ Ref.make(/*#__PURE__*/ HashMap.empty<DataKey, number>()),
})

export const epochIn = (epochs: HashMap.HashMap<DataKey, number>, key: DataKey) =>
  Option.getOrElse(HashMap.get(epochs, key), () => 0)
export const pendingOf = (overlay: Overlay) => overlay.changes.some((change) => !change.kept)

/** A load reached the key: what it brought is newer than every change shown over it. */
export const arrived =
  (state: Overlays) =>
  (key: DataKey): Effect.Effect<void> =>
    Ref.update(
      state.epochs,
      HashMap.modify(key, (epoch) => epoch + 1),
    )

/** Another session: the changes of the one before are nobody's now. */
export const reset = (state: Overlays): Effect.Effect<void> =>
  Effect.andThen(Ref.set(state.overlays, HashMap.empty()), Ref.set(state.epochs, HashMap.empty()))

/** What a screen about to be drawn shows of a key's data: with the changes still
 * pending over it, when it is the very data they were made over. */
export const shownOver =
  (state: Overlays) =>
  (key: DataKey, data: unknown): Effect.Effect<unknown> =>
    Effect.map(Effect.all([Ref.get(state.overlays), Ref.get(state.epochs)]), ([all, epochs]) =>
      Option.getOrElse(
        Option.map(
          Option.filter(
            HashMap.get(all, key),
            (overlay) => pendingOf(overlay) && overlay.epoch === epochIn(epochs, key) && Object.is(overlay.base, data),
          ),
          (overlay) => overlay.shown,
        ),
        () => data,
      ),
    )

/** The optimistic changes shown over the screen's data, as the screen's reads consult them. */
export class PendingChanges
  extends /*#__PURE__*/ Context.Service<
    PendingChanges,
    {
      readonly state: Overlays
      readonly shownOver: (key: DataKey, data: unknown) => Effect.Effect<unknown>
      readonly arrived: (key: DataKey) => Effect.Effect<void>
      readonly reset: Effect.Effect<void>
    }
  >()("adeptus/router/PendingChanges") {}

export const piece = /*#__PURE__*/ Wiring.piece(
  PendingChanges,
  /*#__PURE__*/ Effect.map(overlays, (state) => ({
    state,
    shownOver: shownOver(state),
    arrived: arrived(state),
    reset: reset(state),
  })),
)
