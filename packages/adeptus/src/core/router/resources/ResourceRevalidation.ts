import { Context, Effect, Fiber, Option } from "effect"
import { constTrue } from "effect/Function"
import type { DataKey, ScreenId } from "../../Ids"
import { fromPorts } from "../../store/Store"
import type { CacheRead } from "../../store/Store"
import { keepShown, reportDrawFailure } from "../Background"
import { dataKeyOf } from "../reads/Addresses"
import { KeyReads } from "../reads/Loads"
import { Revalidation } from "../reads/Shapes"
import { isScreen, partAt } from "../screen/Parts"
import { ScreenState } from "../screen/Screens"
import type { Found } from "../screen/State"
import { Lifetimes } from "../session/Generations"
import { Owners } from "../session/Owners"
import { drawnThenRetained, EntryHistory } from "../history/EntryRetention"
import { PendingChanges } from "../actions/PendingChanges"
import type { RefreshRead } from "./RefreshReads"
import { ScreenResources } from "./Resources"
import * as Wiring from "../../effect/Wiring"

// A displayed answer read again: refreshed behind what it shows, or a provisional one
// confirmed at its own level, and delivered to each part that still shows its key.

/** Where an answer goes: a match, and the screen of the page it belongs to (none for a layout's). */
export interface ReadTarget {
  readonly found: Found
  readonly page: Option.Option<ScreenId>
}

/** A displayed answer read again, and delivered where it is still shown. */
export interface Revalidations {
  /** Reserves every part that still shows the key for this answer, at once, before a
   * history write or a resource codec can suspend, and gives back the delivery: a newer
   * answer, even one equal to what is shown, supersedes it for each match. */
  readonly reserveRead: (
    key: DataKey,
    targets: ReadonlyArray<ReadTarget>,
    url: URL,
    answer: CacheRead,
  ) => Effect.Effect<Effect.Effect<void>>
  /** An answer for a match's own key, delivered to it at once. */
  readonly acceptRead: (found: Found, url: URL, page: Option.Option<ScreenId>, answer: CacheRead) => Effect.Effect<void>
  /** Refresh a displayed answer, or confirm a provisional one at its own level, in a
   * fiber of its own. */
  readonly revalidate: (
    found: Found,
    url: URL,
    page: Option.Option<ScreenId>,
    policy: Revalidation,
    refresh: Option.Option<RefreshRead>,
  ) => Effect.Effect<Fiber.Fiber<void>>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const store = yield* fromPorts
  const { now, publishWith, behindScreen } = yield* ScreenState
  const { generation } = yield* Lifetimes
  const { liveOwner } = yield* Owners
  const { read } = yield* KeyReads
  const { reconcile } = yield* ScreenResources
  const { persistData } = yield* EntryHistory
  const { shownOver, arrived } = yield* PendingChanges

  const reserveRead = (key: DataKey, targets: ReadonlyArray<ReadTarget>, url: URL, answer: CacheRead) =>
    Effect.sync(() => {
      /** Whether the store still holds this answer, or nothing (a no-store answer has no Store version). */
      const current = () =>
        Option.match(store.peek(key), {
          onNone: constTrue,
          onSome: (held) => answer.keep && Object.is(held.data, answer.data),
        })
      const screen = now().screen
      const deliveries = targets.flatMap(({ found, page }) =>
        Option.toArray(Option.filter(partAt(screen, found, page), current)).flatMap((part) =>
          Option.toArray(liveOwner(part)).map(({ receive }) => {
            const latest = receive()
            return { part, page, valid: () => latest() && current() }
          }),
        ),
      )
      return Effect.flatMap(shownOver(key, answer.data), (data) =>
        Effect.forEach(
          deliveries,
          ({ part, page, valid }) =>
            Effect.when(
              reconcile(part, url, page, data, valid),
              Effect.sync(() => valid() && !Object.is(part.data, data)),
            ),
          { discard: true },
        ),
      )
    })

  const acceptRead = (found: Found, url: URL, page: Option.Option<ScreenId>, answer: CacheRead) =>
    Effect.flatten(reserveRead(dataKeyOf(found, url), [{ found, page }], url, answer))

  const revalidate = (
    found: Found,
    url: URL,
    page: Option.Option<ScreenId>,
    policy: Revalidation,
    refresh: Option.Option<RefreshRead>,
  ) => {
    const key = dataKeyOf(found, url)
    const job = read(found, url, Option.none(), true)
    const checked = Option.match(refresh, { onNone: () => job, onSome: (shared) => shared.read(key, job) }).pipe(
      Effect.flatMap((answer) =>
        Option.match(page, {
          onNone: () => acceptRead(found, url, page, answer),
          // The page's history snapshot follows its drawing (a no-store one goes first).
          onSome: (screenId) =>
            Effect.flatMap(reserveRead(key, [{ found, page }], url, answer), (draw) =>
              drawnThenRetained(
                answer,
                Effect.andThen(
                  Effect.andThen(arrived(key), draw),
                  Effect.asVoid(
                    publishWith(({ screen }) =>
                      Option.map(Option.liftPredicate(screen, isScreen(screenId)), () => ({
                        source: "network" as const,
                      })),
                    ),
                  ),
                ),
                persistData(found, url, screenId, key, answer),
              ),
            ),
        }),
      ),
      (effect) =>
        Revalidation.$match(policy, {
          Refresh: () => keepShown(effect),
          Confirm: ({ fail }) => Effect.catch(effect, fail),
        }),
      Effect.catchCause(reportDrawFailure),
    )
    return Option.match(page, {
      onNone: () => behindScreen(checked),
      onSome: () => Effect.forkIn(checked, generation().scope),
    })
  }

  return ResourceRevalidation.of({ reserveRead, acceptRead, revalidate })
})

/** A displayed answer read again, and delivered where it is still shown. */
export class ResourceRevalidation
  extends /*#__PURE__*/ Context.Service<ResourceRevalidation, Revalidations>()("adeptus/router/ResourceRevalidation") {}

export const piece = /*#__PURE__*/ Wiring.piece(ResourceRevalidation, make())
