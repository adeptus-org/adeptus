import { Array as Arr, Boolean as Bool, Context, Effect, Fiber, MutableRef, Option, type Scope } from "effect"
import type { RefreshRead } from "./Refreshes"
import type { DataKey, ScreenId } from "../../Ids"
import { pinRead } from "../../store/Evidence"
import { fromPorts } from "../../store/Store"
import type { CacheRead } from "../../store/Store"
import { keepShown, reportBackground } from "../Background"
import { dataKeyOf } from "../reads/Addresses"
import { KeyReads } from "../reads/Loads"
import { Revalidation } from "../reads/Shapes"
import { sameMatch } from "../screen/Matches"
import { isScreen, pageOf, partAt, withPart } from "../screen/Parts"
import { ScreenState } from "../screen/Screens"
import { layoutsOf } from "../screen/State"
import type { Found, LoadErrorData, Part } from "../screen/State"
import { Lifetimes } from "../session/Generations"
import { Owners } from "../session/Owners"
import { drawnThenRetained, EntryHistory } from "../history/EntryRetention"
import { PendingChanges } from "../actions/PendingChanges"
import { ScreenResources, type PreparedRefresh } from "./Resources"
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
  /** Identify the mounted targets before starting or joining their read. */
  readonly prepareRead: (
    key: DataKey,
    targets: Arr.NonEmptyReadonlyArray<ReadTarget>,
    url: URL,
    force: boolean,
    refresh?: RefreshRead,
  ) => Effect.Effect<PreparedRefresh, never, Scope.Scope>
  /** Refresh a displayed answer, or confirm a provisional one at its own level, in a
   * fiber of its own. */
  readonly revalidate: (
    found: Found,
    url: URL,
    page: Option.Option<ScreenId>,
    policy: Revalidation,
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

  /** What the parts still shown say of their last refresh: why it failed, or nothing. */
  const say = (targets: ReadonlyArray<ReadTarget>, refreshError: LoadErrorData | undefined) =>
    publishWith(({ screen }) => {
      const next = Arr.reduce(targets, screen, (screen, { found, page }) =>
        partAt(screen, found, page).pipe(
          Option.filter((part) => part.refreshError !== refreshError),
          Option.flatMap(() => withPart(screen, found, page, (part) => ({ ...part, refreshError }))),
          Option.getOrElse(() => screen),
        ),
      )
      return Bool.match(next === screen, { onTrue: Option.none, onFalse: () => Option.some({ screen: next }) })
    })

  const prepareRead: Revalidations["prepareRead"] = Effect.fnUntraced(function* (key, targets, url, force, refresh) {
    yield* say(targets, undefined)
    const evidence = pinRead(store, key)
    const mounted = targets.flatMap(({ found, page }) =>
      Option.toArray(liveOwner(found)).map((owner) => ({ found, page, owner })),
    )
    // The producer identifies the policy only. Starting a read never revokes a valid publication.
    const producing = MutableRef.make<symbol | undefined>(undefined)
    const observe = (execution: symbol) => {
      MutableRef.set(producing, execution)
      if (refresh) for (const { owner } of mounted) owner.publication.refreshing(execution, { read: refresh, force })
    }
    if (refresh)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const { owner } of mounted) owner.publication.finished(refresh)
        }),
      )
    const draw = Effect.fnUntraced(function* (answer: CacheRead) {
      const result = evidence(answer, MutableRef.get(producing))
      const { current, id } = result
      if (!current()) return
      const screen = now().screen
      yield* arrived(key)
      const data = yield* shownOver(key, answer.data)
      // A visit may have drawn the same key since this read began, from the answer this one
      // replaces: it follows too. An answer nobody keeps is told to no screen otherwise.
      const at = new URL(screen.href, url)
      const parts: ReadonlyArray<Part> = [...layoutsOf(screen), ...Option.toArray(pageOf(screen))]
      const arrivals = parts
        .filter((part) => part.key === key && !mounted.some(({ found }) => sameMatch(found, part)))
        .flatMap((part) =>
          Option.toArray(liveOwner(part)).map((owner) => ({
            found: owner.found,
            page: Option.map(
              Option.liftPredicate(part, (level) => "screenId" in level),
              (level) => level.screenId,
            ),
            owner,
            url: at,
          })),
        )
      yield* Effect.forEach(
        [...mounted.map((target) => ({ ...target, url })), ...arrivals],
        ({ found, page, owner, url }) =>
          Effect.gen(function* () {
            const part = partAt(screen, found, page)
            if (Option.isNone(part)) return
            const valid = () =>
              current() &&
              Option.exists(liveOwner(found), (active) => active === owner) &&
              Option.isSome(partAt(now().screen, found, page))
            if (!valid()) return
            const render = Effect.gen(function* () {
              yield* reconcile(part.value, url, page, data, {
                ...result,
                current: valid,
                policy: !answer.keep && refresh ? { read: refresh, force } : undefined,
              })
              if (!owner.publication.accepted(id)) return
              if (Option.isNone(page)) return
              yield* publishWith(({ screen, source }) =>
                Option.map(
                  Option.liftPredicate(
                    screen,
                    (current) =>
                      valid() &&
                      isScreen(page.value)(current) &&
                      current._tag === "Ready" &&
                      current.key === key &&
                      source !== answer.source,
                  ),
                  () => ({ source: answer.source }),
                ),
              )
            })
            if (Option.isNone(page)) return yield* render
            yield* drawnThenRetained(
              answer,
              render,
              Effect.suspend(() =>
                valid() && (!answer.storable || owner.publication.accepted(id))
                  ? persistData(found, url, screen.screenId, key, answer)
                  : Effect.void,
              ),
            )
          }),
        { concurrency: "unbounded", discard: true },
      )
    })
    return {
      read: read(Arr.lastNonEmpty(targets).found, url, Option.none(), force, { observe }),
      draw,
      keep: (error) => say(targets, error),
    }
  })

  const revalidate = (found: Found, url: URL, page: Option.Option<ScreenId>, policy: Revalidation) => {
    const key = dataKeyOf(found, url)
    const checked = prepareRead(key, [{ found, page }], url, true).pipe(
      Effect.flatMap(({ read, draw, keep }) => {
        const drawn = Effect.flatMap(read, draw)
        return Revalidation.$match(policy, {
          Refresh: () => keepShown(Effect.tapError(drawn, keep)),
          Confirm: ({ fail }) => Effect.catch(drawn, fail),
        })
      }),
      Effect.scoped,
      Effect.catchCause(reportBackground("A screen's data could not be read again behind it")),
    )
    return Option.match(page, {
      onNone: () => behindScreen(checked),
      onSome: () => Effect.forkIn(checked, generation().scope),
    })
  }

  return ResourceRevalidation.of({ prepareRead, revalidate })
})

/** A displayed answer read again, and delivered where it is still shown. */
export class ResourceRevalidation
  extends /*#__PURE__*/ Context.Service<ResourceRevalidation, Revalidations>()("adeptus/router/ResourceRevalidation") {}

export const piece = /*#__PURE__*/ Wiring.piece(ResourceRevalidation, make())
