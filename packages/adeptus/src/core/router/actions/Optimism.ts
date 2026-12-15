import { Array as Arr, Boolean as Bool, Context, Effect, HashMap, Layer, Match, Option, Ref, Semaphore } from "effect"
import { Navigation } from "../../Navigation"
import type { DataKey, RunId, ScreenId } from "../../Ids"
import { pageOf } from "../screen/Parts"
import { layoutsOf } from "../screen/State"
import type { Part } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { ScreenResources } from "../resources/Resources"
import { JournalWriter } from "../../journal/Writer"
import { epochIn, pendingOf } from "./PendingChanges"
import type { Change, Overlay } from "./PendingChanges"
import { PendingChanges } from "./PendingChanges"

// Applying and settling an action's optimistic changes over the screen (see PendingChanges).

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
const compose = (base: unknown, changes: ReadonlyArray<Change>) =>
  Arr.reduce(changes, base, (data, { change }) => change(data))

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { now } = yield* ScreenState
  const { redraw } = yield* ScreenResources
  const { state } = yield* PendingChanges
  const journal = yield* JournalWriter
  const backend = yield* Navigation
  const { overlays, epochs } = state
  // One change of the overlays at a time: each reads what the screen shows and redraws it.
  const lock = yield* Semaphore.make(1)

  const partsOf = (key: DataKey): ReadonlyArray<Shown> => {
    const screen = now().screen
    return [
      ...layoutsOf(screen).map((part): Shown => ({ part, page: Option.none() })),
      ...Option.toArray(pageOf(screen)).map((part): Shown => ({ part, page: Option.some(part.screenId) })),
    ].filter(({ part }) => part.key === key)
  }

  /** Whether a part shows the overlay: what it makes, or the base it is made over. */
  const showsOverlay =
    (overlay: Overlay) =>
    ({ part }: Shown) =>
      Object.is(part.data, overlay.base) || Object.is(part.data, overlay.shown)

  /** `data` on each part of the key that shows what `from` says: what it shows otherwise
   * is newer, and stays. */
  const show = (key: DataKey, from: (shown: Shown) => boolean, data: unknown) =>
    Effect.suspend(() => {
      const url = new URL(now().screen.href, backend.currentUrl())
      return Effect.forEach(
        partsOf(key).filter((shown) => from(shown) && !Object.is(shown.part.data, data)),
        ({ part, page }) => redraw(part, url, page, data),
        { discard: true },
      )
    })

  /** The key's overlay, while no load reached it and a part still shows it: one a
   * newer load replaced is over, whatever value it brought. */
  const liveOverlay = (key: DataKey) =>
    Effect.gen(function* () {
      const epoch = epochIn(yield* Ref.get(epochs), key)
      return Option.filter(
        HashMap.get(yield* Ref.get(overlays), key),
        (overlay) => overlay.epoch === epoch && partsOf(key).some(showsOverlay(overlay)),
      )
    })

  /** Shows the change over the key's data, on every part that shows it. Nothing on
   * screen shows the key: nothing to change. A change that throws is a defect of the
   * action that made it, and nothing is shown. */
  const apply = (id: RunId, key: DataKey, change: (data: unknown) => unknown) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const live = yield* liveOverlay(key)
        const epoch = epochIn(yield* Ref.get(epochs), key)
        const start = Option.match(live, {
          onSome: (overlay) => Option.some(overlay),
          onNone: () =>
            Option.map(Arr.head(partsOf(key)), ({ part }): Overlay => ({
              base: part.data,
              changes: [],
              shown: part.data,
              epoch,
            })),
        })
        if (Option.isSome(start)) {
          const overlay = start.value
          const changes: ReadonlyArray<Change> = [...overlay.changes, { id, change, kept: false }]
          const shown = yield* Effect.sync(() => compose(overlay.base, changes))
          yield* Ref.update(epochs, HashMap.set(key, epoch))
          yield* Ref.update(
            overlays,
            HashMap.set(key, { base: overlay.base, changes, shown, epoch: overlay.epoch } satisfies Overlay),
          )
          yield* journal.write({
            _tag: "OptimisticUpdated",
            run: id,
            key,
            phase: "apply",
            depth: changes.length,
            epoch: overlay.epoch,
          })
          yield* show(key, showsOverlay(overlay), shown)
        }
      }),
    )

  /** Settles a change. Taken back, the others are shown again over the same base:
   * none of them, what the parts showed before. A part a load reached meanwhile shows
   * something newer, and keeps it. Once none is pending, the key's overlay goes: what
   * it shows stays until a load replaces it. */
  const settle = (id: RunId, key: DataKey, how: Settle) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const mine = Option.filter(HashMap.get(yield* Ref.get(overlays), key), (overlay) =>
          overlay.changes.some((change) => change.id === id),
        )
        const epoch = epochIn(yield* Ref.get(epochs), key)
        if (Option.isSome(mine)) {
          const overlay = mine.value
          // A load reached the key since: what it brought is newer, and stays.
          const replaced = overlay.epoch !== epoch
          const changes = settling[how](overlay.changes, id)
          let failed = false
          const next = yield* Match.value(how).pipe(
            Match.when("keep", () => Effect.succeed({ changes, shown: overlay.shown })),
            Match.when("takeBack", () =>
              Effect.try(() => compose(overlay.base, changes)).pipe(
                Effect.map((shown) => ({ changes, shown })),
                // Another change no longer applies without this one: what the parts
                // showed before is shown, and the next load brings the rest.
                Effect.catch((error) => {
                  failed = true
                  return Effect.as(
                    Effect.logWarning(`An optimistic change to ${key} could not be applied again.`, error),
                    { changes: Arr.empty<Change>(), shown: overlay.base },
                  )
                }),
              ),
            ),
            Match.exhaustive,
          )
          const pending = next.changes.some((change) => !change.kept)
          if (!pending) yield* Ref.update(epochs, HashMap.remove(key))
          yield* Ref.update(overlays, (all) =>
            Bool.match(pending, {
              onTrue: () =>
                HashMap.set(all, key, {
                  base: overlay.base,
                  changes: next.changes,
                  shown: next.shown,
                  epoch: overlay.epoch,
                }),
              onFalse: () => HashMap.remove(all, key),
            }),
          )
          const phase = replaced ? "replaced" : failed ? "failed" : how
          yield* journal.write({
            _tag: "OptimisticUpdated",
            run: id,
            key,
            phase,
            depth: next.changes.length,
            epoch: overlay.epoch,
          })
          yield* Effect.when(
            show(key, showsOverlay(overlay), next.shown),
            Effect.sync(() => !replaced),
          )
        }
      }),
    )

  /** A screen just drawn shows the changes still pending over each key it shows, on
   * each part that shows the same data they were made over. */
  const catchUp = lock.withPermits(1)(
    Effect.gen(function* () {
      const all = yield* Ref.get(epochs)
      const pending = [...(yield* Ref.get(overlays))].filter(
        ([key, overlay]) => pendingOf(overlay) && overlay.epoch === epochIn(all, key),
      )
      yield* Effect.forEach(
        pending,
        ([key, overlay]) => show(key, ({ part }) => Object.is(part.data, overlay.base), overlay.shown),
        { discard: true },
      )
    }),
  )

  return { apply, settle, catchUp }
})

type Optimism = Effect.Success<ReturnType<typeof make>>

/** The optimistic changes an action shows over the screen, until its answer arrives. */
export class OptimisticChanges
  extends /*#__PURE__*/ Context.Service<OptimisticChanges, Pick<Optimism, "apply" | "settle">>()(
    "adeptus/router/OptimisticChanges",
  ) {}

/** A screen just drawn catching up with the changes still pending. */
export class PendingCatchUp
  extends /*#__PURE__*/ Context.Service<PendingCatchUp, Pick<Optimism, "catchUp">>()("adeptus/router/PendingCatchUp") {}

/** Both views of one set of overlays, under one lock: made once. */
export const layer = /*#__PURE__*/ Layer.effectContext(
  /*#__PURE__*/ Effect.map(make(), ({ apply, settle, catchUp }) =>
    Context.make(OptimisticChanges, { apply, settle }).pipe(Context.add(PendingCatchUp, { catchUp })),
  ),
)
