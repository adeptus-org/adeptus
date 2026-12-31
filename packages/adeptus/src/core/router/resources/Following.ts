import { Context, Effect, Option, PubSub, Scope } from "effect"
import { Navigation } from "../../Navigation"
import { DataKey } from "../../Ids"
import { showRead } from "../../query/PublishedResource"
import { heldEvidence } from "../../store/Evidence"
import { operationOf } from "../../journal/OperationEnvelope"
import { JournalWriter } from "../../journal/Writer"
import { fromPorts } from "../../store/Store"
import { detached } from "../../effect/services"
import { reportBackground } from "../Background"
import { hasLayouts, pageOf, showsReady } from "../screen/Parts"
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
  const { now, publishWith, behindScreen } = yield* ScreenState
  const { liveOwner, boundKeys } = yield* Owners
  const { blocksPrevious } = yield* ShippedAnswers
  const { visibleKey } = yield* KeysShown
  const { reconcile } = yield* ScreenResources
  const { arrived, shownOver } = yield* PendingChanges
  const backend = yield* Navigation
  const { operations } = yield* JournalWriter
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  // A key written anywhere (a load, a revalidation, a change the app made) reaches
  // the screen that shows it, in place.

  /** A part whose data was loaded since its refresh failed says so no more. */
  const loadedSince = <P extends Part>(part: P, key: DataKey): P =>
    part.key === key && part.refreshError ? { ...part, refreshError: undefined } : part

  /** Project the raw value only onto slots which still follow this key. */
  const told = <P extends Part>(part: P, key: DataKey, raw: unknown): P => {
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
    return arrived.length ? { ...part, resources: { ...part.resources, ...Object.fromEntries(arrived) } } : part
  }

  const onChange = Effect.fn("Router.onChange", { captureStackTrace: false })(function* (key: DataKey) {
    const peeked = store.peek(key)
    if (Option.isNone(peeked)) return
    const held = peeked.value
    const evidence = heldEvidence(store, key, held)
    const data = yield* shownOver(key, held.data)
    const shown = now().screen
    const url = new URL(shown.href, yield* backend.currentUrl)
    const apply = Effect.gen(function* () {
      yield* publishWith(({ screen }) => {
        if (!hasLayouts(screen) || !evidence.current()) return Option.none()
        const follow = <P extends Part>(part: P) => told(loadedSince(part, key), key, held.data)
        const layouts = screen.layouts.map(follow)
        const page = screen._tag === "Ready" ? follow(screen) : screen
        if (page === screen && layouts.every((layout, i) => layout === screen.layouts[i])) return Option.none()
        return Option.some({ screen: { ...page, layouts } })
      })
      const parts: ReadonlyArray<Part> = [...layoutsOf(shown), ...Option.toArray(pageOf(shown))]
      yield* Effect.forEach(
        parts.filter((part) => part.key === key),
        (part) => {
          const page = Option.map(
            Option.liftPredicate(part, (level) => "screenId" in level),
            (level) => level.screenId,
          )
          return reconcile(part, url, page, data, evidence)
        },
        { concurrency: "unbounded", discard: true },
      )
    })
    yield* apply.pipe(operations.resume(operationOf(held)))
  })
  // An asynchronous argument encoder for one key must not block subsequent writes
  // (including a newer value for that key). Screen work starts immediately.
  const followChange = (key: DataKey) =>
    behindScreen(
      onChange(key).pipe(Effect.catchCause(reportBackground("A change to the screen's data could not be followed"))),
    )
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
