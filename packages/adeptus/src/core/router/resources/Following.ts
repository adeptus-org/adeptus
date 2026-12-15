import { Context, Effect, Option, PubSub, Scope } from "effect"
import { constFalse } from "effect/Function"
import { Navigation } from "../../Navigation"
import { DataKey, ScreenId } from "../../Ids"
import { showRead } from "../../query/PublishedResource"
import { operationOf } from "../../journal/OperationEnvelope"
import { JournalWriter } from "../../journal/Writer"
import { fromPorts } from "../../store/Store"
import { detached } from "../../effect/services"
import { reportDrawFailure } from "../Background"
import { hasLayouts, pageOf, showsReady } from "../screen/Parts"
import { matchOf } from "../screen/Matches"
import type { MatchId } from "../../Ids"
import type { BindingUpdate } from "./ResourceBindings"
import type { Changed } from "../screen/Screens"
import { layoutsOf } from "../screen/State"
import type { Part, ScreenData } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { Owners } from "../session/Owners"
import { ScreenResources } from "./Resources"
import { PendingChanges } from "../actions/PendingChanges"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { KeysShown } from "./KeysShown"
import * as Wiring from "../../effect/Wiring"

/** The screen following what its keys hold. */
export interface Following {
  /** Tells a screen just committed of what its keys hold now: its data, its layouts'
   * and its resources'. A key that did not change since it was read changes nothing.
   * After an action, only the parts' own keys: each resource has a forced read of its own. */
  readonly catchUp: (screen: ScreenData, afterAction: boolean) => Effect.Effect<void>
}

/** The store's changes, followed to the screen that shows their keys: a change reaches
 * it in place. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { now, modify, behindScreen } = yield* ScreenState
  const { liveOwner, boundKeys } = yield* Owners
  const { blocksPrevious } = yield* ShippedAnswers
  const { visibleKey } = yield* KeysShown
  const { planBindings, startJobs } = yield* ScreenResources
  const { arrived, shownOver } = yield* PendingChanges
  const backend = yield* Navigation
  const { operations } = yield* JournalWriter
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  // A key written anywhere (a load, a revalidation, a change the app made) reaches
  // the screen that shows it, in place.

  /** A part of the screen as a key's new value leaves it: its data, if the key is
   * its own (its resources then follow from the data, bound again), and each of its
   * resources that reads the key. None if nothing of it changed. */
  const told = <P extends Part>(
    part: P,
    key: DataKey,
    data: unknown,
    raw: unknown,
    plans: ReadonlyMap<MatchId, BindingUpdate>,
  ) => {
    const owner = liveOwner(part)
    const arrived = Option.toArray(owner)
      .flatMap(({ resources }) => Array.from(resources))
      .filter(
        ([name, entry]) =>
          Option.isNone(entry.keyError) &&
          entry.key === key &&
          !blocksPrevious(key, entry.asked, raw) &&
          !showsReady(part.resources[name], raw),
      )
      .map(([name, read]) => [name, showRead(read, { _tag: "Ready", value: raw })] as const)
    const resources = Option.map(
      Option.liftPredicate(arrived, (entries) => entries.length > 0),
      (entries) => ({ ...part.resources, ...Object.fromEntries(entries) }),
    )
    const plan = Option.filter(
      Option.fromUndefinedOr(plans.get(matchOf(part))),
      (plan) =>
        part.key === key && !Object.is(part.data, data) && Option.exists(owner, (active) => active === plan.owner),
    )
    return Option.match(plan, {
      onNone: () => Option.map(resources, (next) => ({ part: { ...part, resources: next }, jobs: [] })),
      onSome: (plan) => {
        const changed = { ...part, data, resources: Option.getOrElse(resources, () => part.resources) }
        const update = plan.apply(changed)
        return Option.some({ part: { ...changed, resources: update.resources }, jobs: update.jobs })
      },
    })
  }

  const onChange = Effect.fn("Router.onChange", { captureStackTrace: false })(function* (key: DataKey) {
    const peeked = store.peek(key)
    if (Option.isNone(peeked)) return
    const held = peeked.value
    // What the screen shows of it: with the optimistic changes still pending over this
    // very value, which a screen just drawn catches up with too.
    const data = yield* shownOver(key, held.data)
    const shown = now().screen
    const url = new URL(shown.href, yield* backend.currentUrl)
    const plans = new Map<MatchId, BindingUpdate>()
    const preparePart = Effect.fnUntraced(function* (part: Part, page: Option.Option<ScreenId>) {
      if (part.key !== key || Object.is(part.data, data)) return
      const owner = liveOwner(part)
      if (Option.isSome(owner)) {
        plans.set(matchOf(part), yield* planBindings(owner.value, url, page, data, constFalse))
      }
    })
    for (const part of layoutsOf(shown)) yield* preparePart(part, Option.none())
    const shownPage = pageOf(shown)
    if (Option.isSome(shownPage)) yield* preparePart(shownPage.value, Option.some(shownPage.value.screenId))
    yield* modify(({ screen }): Changed<ReadonlyArray<Effect.Effect<void>>> => {
      if (!hasLayouts(screen) || !Option.exists(store.peek(key), (latest) => Object.is(latest.data, held.data)))
        return [[], Option.none()]
      const layouts = screen.layouts.map((layout) => ({ layout, change: told(layout, key, data, held.data, plans) }))
      const page = Option.flatMap(pageOf(screen), (page) => told(page, key, data, held.data, plans))
      const changes = [...layouts.flatMap(({ change }) => Option.toArray(change)), ...Option.toArray(page)]
      if (!changes.length) return [[], Option.none()]
      return [
        changes.flatMap(({ jobs }) => jobs),
        Option.some({
          screen: {
            ...Option.match(page, { onNone: () => screen, onSome: ({ part }) => part }),
            layouts: layouts.map(({ layout, change }) =>
              Option.match(change, { onNone: () => layout, onSome: ({ part }) => part }),
            ),
          },
        }),
      ]
    }, startJobs).pipe(operations.resume(operationOf(held)))
  }, Effect.scoped)
  // An asynchronous argument encoder for one key must not block subsequent writes
  // (including a newer value for that key). Screen work starts immediately.
  const followChange = (key: DataKey) => behindScreen(onChange(key).pipe(Effect.catchCause(reportDrawFailure)))
  /** Tells a screen just committed of what its keys hold now: its data, its layouts'
   * and its resources'. A key that did not change since it was read changes nothing. */
  const catchUp = (screen: ScreenData, afterAction: boolean) => {
    const parts: ReadonlyArray<Part> = [...Option.toArray(pageOf(screen)), ...layoutsOf(screen)]
    // After a POST each resource has its own forced read to deliver. The
    // previous cached answer must not replace Loading while that read runs.
    const keys = new Set(parts.flatMap((part) => (afterAction ? [part.key] : [part.key, ...boundKeys(part)])))
    return Effect.forEach(keys, followChange, { discard: true })
  }
  const changes = yield* store.changes
  const changed = Effect.map(PubSub.take(changes), (name) => DataKey.make(name))
  yield* Effect.forkIn(
    detached(Effect.forever(Effect.flatMap(changed, (key) => Effect.andThen(arrived(key), followChange(key))))),
    scope,
  )
  yield* store.retainWhile(visibleKey)

  return ScreenFollowing.of({ catchUp })
})

/** The screen following what its keys hold: every change reaches what shows it, and a
 * screen just committed catches up with what changed since it was read. */
export class ScreenFollowing
  extends /*#__PURE__*/ Context.Service<ScreenFollowing, Following>()("adeptus/router/ScreenFollowing") {}

export const piece = /*#__PURE__*/ Wiring.piece(ScreenFollowing, make())
