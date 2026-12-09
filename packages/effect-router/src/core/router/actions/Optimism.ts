import { Array as Arr, Boolean as Bool, Context, Effect, HashMap, Layer, Match, Option, Ref, Semaphore } from "effect"
import { Navigation } from "../../../navigation/Navigation"
import type { RunId, ScreenId } from "../../Ids"
import { pageOf } from "../screen/Parts"
import { layoutsOf } from "../screen/State"
import type { Part, State } from "../screen/State"

// The optimistic changes of the actions in flight, shown over the data on screen, as
// `useOptimistic` does: the store never holds them. What a part shows while changes
// are made over its key is what it showed before the first of them, with each change
// over it in the order it was made: on every part of the screen showing that key, and
// on a screen drawn meanwhile with that same data. A change kept stays shown until a
// load replaces it; one taken back leaves the others shown over that same base. A load
// that reaches the part meanwhile is newer than all of them, and none is shown over it.

/** One action's change over a key: pending, or kept once the action saved. */
interface Change {
  readonly id: RunId
  readonly change: (data: unknown) => unknown
  readonly kept: boolean
}

/** A key's changes over what its parts showed before the first, and what they make. */
interface Overlay {
  readonly base: unknown
  readonly changes: ReadonlyArray<Change>
  readonly shown: unknown
  /** How many loads had reached the key when it was made: one more, and it is over. */
  readonly epoch: number
}

/** The overlays of a router, by key, and how many loads have reached each key: what
 * the screen's own reads consult, apart from what changes them. */
export interface Overlays {
  readonly overlays: Ref.Ref<HashMap.HashMap<string, Overlay>>
  readonly epochs: Ref.Ref<HashMap.HashMap<string, number>>
}

export const overlays: Effect.Effect<Overlays> = Effect.all({
  overlays: Ref.make(HashMap.empty<string, Overlay>()),
  epochs: Ref.make(HashMap.empty<string, number>()),
})

const epochIn = (epochs: HashMap.HashMap<string, number>, key: string) => Option.getOrElse(HashMap.get(epochs, key), () => 0)
const pendingOf = (overlay: Overlay) => overlay.changes.some((change) => !change.kept)

/** A load reached the key: what it brought is newer than every change shown over it. */
export const arrived = (state: Overlays) => (key: string): Effect.Effect<void> =>
  Ref.update(state.epochs, HashMap.modify(key, (epoch) => epoch + 1))

/** Another session: the changes of the one before are nobody's now. */
export const reset = (state: Overlays): Effect.Effect<void> =>
  Effect.andThen(Ref.set(state.overlays, HashMap.empty()), Ref.set(state.epochs, HashMap.empty()))

/** What a screen about to be drawn shows of a key's data: with the changes still
 * pending over it, when it is the very data they were made over. */
export const shownOver = (state: Overlays) => (key: string, data: unknown): Effect.Effect<unknown> =>
  Effect.map(Effect.all([Ref.get(state.overlays), Ref.get(state.epochs)]), ([all, epochs]) =>
    Option.getOrElse(
      Option.map(
        Option.filter(HashMap.get(all, key), (overlay) => pendingOf(overlay) && overlay.epoch === epochIn(epochs, key) && Object.is(overlay.base, data)),
        (overlay) => overlay.shown,
      ),
      () => data,
    ))

/** A part of the screen that shows a key's data, with the page it is (None: a layout). */
interface Shown {
  readonly part: Part
  readonly page: Option.Option<ScreenId>
}

/** How a change is settled: kept (its action saved), or taken back. A kept change is
 * never taken back: what was saved stays on screen. */
export type Settle = "keep" | "takeBack"

const settling: { readonly [How in Settle]: (changes: ReadonlyArray<Change>, id: RunId) => ReadonlyArray<Change> } = {
  keep: (changes, id) => changes.map((change) => ({ ...change, kept: change.kept || change.id === id })),
  takeBack: (changes, id) => changes.filter((change) => change.kept || change.id !== id),
}

/** The changes applied in order over a base. Each is the app's function, and may throw. */
const compose = (base: unknown, changes: ReadonlyArray<Change>) => Arr.reduce(changes, base, (data, { change }) => change(data))

export const make = Effect.fnUntraced(function*(deps: {
  readonly now: () => State
  /** Shows `data` in place of what the part shows, in place, if it still shows it. */
  readonly redraw: (part: Part, url: URL, page: Option.Option<ScreenId>, data: unknown) => Effect.Effect<void>
  readonly state: Overlays
}) {
  const backend = yield* Navigation
  const { overlays, epochs } = deps.state
  // One change of the overlays at a time: each reads what the screen shows and redraws it.
  const lock = yield* Semaphore.make(1)

  const partsOf = (key: string): ReadonlyArray<Shown> => {
    const screen = deps.now().screen
    return [
      ...layoutsOf(screen).map((part): Shown => ({ part, page: Option.none() })),
      ...Option.toArray(pageOf(screen)).map((part): Shown => ({ part, page: Option.some(part.screenId) })),
    ].filter(({ part }) => part.key === key)
  }

  /** Whether a part shows the overlay: what it makes, or the base it is made over. */
  const showsOverlay = (overlay: Overlay) => ({ part }: Shown) => Object.is(part.data, overlay.base) || Object.is(part.data, overlay.shown)

  /** `data` on each part of the key that shows what `from` says: what it shows otherwise
   * is newer, and stays. */
  const show = (key: string, from: (shown: Shown) => boolean, data: unknown) =>
    Effect.suspend(() => {
      const url = new URL(deps.now().screen.href, backend.currentUrl())
      return Effect.forEach(
        partsOf(key).filter((shown) => from(shown) && !Object.is(shown.part.data, data)),
        ({ part, page }) => deps.redraw(part, url, page, data),
        { discard: true },
      )
    })

  /** The key's overlay, while no load reached it and a part still shows it: one a
   * newer load replaced is over, whatever value it brought. */
  const liveOverlay = (key: string) =>
    Effect.gen(function*() {
      const epoch = epochIn(yield* Ref.get(epochs), key)
      return Option.filter(HashMap.get(yield* Ref.get(overlays), key), (overlay) =>
        overlay.epoch === epoch && partsOf(key).some(showsOverlay(overlay)))
    })

  /** Shows the change over the key's data, on every part that shows it. Nothing on
   * screen shows the key: nothing to change. A change that throws is a defect of the
   * action that made it, and nothing is shown. */
  const apply = (id: RunId, key: string, change: (data: unknown) => unknown) =>
    lock.withPermits(1)(Effect.gen(function*() {
      const live = yield* liveOverlay(key)
      const epoch = epochIn(yield* Ref.get(epochs), key)
      const start = Option.match(live, {
        onSome: (overlay) => Option.some(overlay),
        onNone: () => Option.map(Arr.head(partsOf(key)), ({ part }): Overlay => ({ base: part.data, changes: [], shown: part.data, epoch })),
      })
      for (const overlay of Option.toArray(start)) {
        const changes: ReadonlyArray<Change> = [...overlay.changes, { id, change, kept: false }]
        const shown = yield* Effect.sync(() => compose(overlay.base, changes))
        yield* Ref.update(epochs, HashMap.set(key, epoch))
        yield* Ref.update(overlays, HashMap.set(key, { base: overlay.base, changes, shown, epoch: overlay.epoch } satisfies Overlay))
        yield* show(key, showsOverlay(overlay), shown)
      }
    }))

  /** Settles a change. Taken back, the others are shown again over the same base:
   * none of them, what the parts showed before. A part a load reached meanwhile shows
   * something newer, and keeps it. Once none is pending, the key's overlay goes: what
   * it shows stays until a load replaces it. */
  const settle = (id: RunId, key: string, how: Settle) =>
    lock.withPermits(1)(Effect.gen(function*() {
      const mine = Option.filter(HashMap.get(yield* Ref.get(overlays), key), (overlay) => overlay.changes.some((change) => change.id === id))
      const epoch = epochIn(yield* Ref.get(epochs), key)
      for (const overlay of Option.toArray(mine)) {
        // A load reached the key since: what it brought is newer, and stays.
        const replaced = overlay.epoch !== epoch
        const changes = settling[how](overlay.changes, id)
        const next = yield* Match.value(how).pipe(
          Match.when("keep", () => Effect.succeed({ changes, shown: overlay.shown })),
          Match.when("takeBack", () =>
            Effect.try(() => compose(overlay.base, changes)).pipe(
              Effect.map((shown) => ({ changes, shown })),
              // Another change no longer applies without this one: what the parts
              // showed before is shown, and the next load brings the rest.
              Effect.catch((error) =>
                Effect.as(
                  Effect.logWarning(`An optimistic change to ${key} could not be applied again.`, error),
                  { changes: Arr.empty<Change>(), shown: overlay.base },
                )
              ),
            )),
          Match.exhaustive,
        )
        const pending = next.changes.some((change) => !change.kept)
        if (!pending) yield* Ref.update(epochs, HashMap.remove(key))
        yield* Ref.update(overlays, (all) =>
          Bool.match(pending, {
            onTrue: () => HashMap.set(all, key, { base: overlay.base, changes: next.changes, shown: next.shown, epoch: overlay.epoch }),
            onFalse: () => HashMap.remove(all, key),
          }))
        yield* Effect.when(show(key, showsOverlay(overlay), next.shown), Effect.sync(() => !replaced))
      }
    }))

  /** A screen just drawn shows the changes still pending over each key it shows, on
   * each part that shows the same data they were made over. */
  const catchUp = lock.withPermits(1)(Effect.gen(function*() {
    const all = yield* Ref.get(epochs)
    const pending = [...yield* Ref.get(overlays)].filter(([key, overlay]) => pendingOf(overlay) && overlay.epoch === epochIn(all, key))
    yield* Effect.forEach(pending, ([key, overlay]) => show(key, ({ part }) => Object.is(part.data, overlay.base), overlay.shown), { discard: true })
  }))

  return { apply, settle, catchUp }
})

export type Optimism = Effect.Success<ReturnType<typeof make>>

/** The optimistic changes shown over the screen's data, as the screen's reads consult them. */
export class PendingChanges extends Context.Service<PendingChanges, {
  readonly state: Overlays
  readonly shownOver: (key: string, data: unknown) => Effect.Effect<unknown>
  readonly arrived: (key: string) => Effect.Effect<void>
  readonly reset: Effect.Effect<void>
}>()("effect-router/router/PendingChanges") {}

export const pendingLayer = Layer.effect(PendingChanges, Effect.map(overlays, (state) => ({
  state, shownOver: shownOver(state), arrived: arrived(state), reset: reset(state),
})))
