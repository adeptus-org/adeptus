import { Context, Effect, FiberSet, Layer, MutableRef, Option, PubSub, Scope } from "effect"
import { constFalse } from "effect/Function"
import { Navigation } from "../../../navigation/Navigation"
import type { ScreenId } from "../../Ids"
import { fromPorts } from "../../store/Store"
import { boundResource } from "../../query/RouteQuery"
import { detached } from "../../effect/services"
import { reportBackground, reportDrawFailure } from "../Background"
import { hasLayouts, pageOf } from "../screen/Parts"
import type { BindingUpdate } from "./ResourceBindings"
import type { Changed } from "../screen/Screens"
import { layoutsOf } from "../screen/State"
import type { Part, ScreenData } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { Lifetimes } from "../session/Generations"
import { ScreenWork } from "../screen/ScreenWork"
import { Owners } from "../session/Owners"
import { ScreenResources } from "./Resources"
import { Refreshing } from "./Refresh"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { PendingChanges } from "../actions/PendingChanges"

/** The store's changes and expirations, followed to the screen that shows their keys:
 * a change reaches it in place, an expired key it shows loads again behind it. */
export const make = Effect.fnUntraced(function*() {
  const { now, modify } = yield* ScreenState
  const { generation } = yield* Lifetimes
  const { fibers: screenFibers } = yield* ScreenWork
  const { mounted, liveOwner, boundKeys } = yield* Owners
  const { planBindings, startJobs } = yield* ScreenResources
  const { refreshBehind } = yield* Refreshing
  const { releaseExpired: expired } = yield* ShippedAnswers
  const { arrived, shownOver } = yield* PendingChanges
  const backend = yield* Navigation
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  // A key written anywhere (a load, a revalidation, a change the app made) reaches
  // the screen that shows it, in place.

  /** A part of the screen as a key's new value leaves it: its data, if the key is
   * its own (its resources then follow from the data, bound again), and each of its
   * resources that reads the key. None if nothing of it changed. */
  const told = <P extends Part>(part: P, key: string, data: unknown, raw: unknown, plans: ReadonlyMap<object, BindingUpdate>) => {
    const owner = mounted.get(part.params)
    const arrived = Array.from(owner?.resources ?? [])
      .filter(([name, entry]) =>
        Option.isNone(entry.keyError) && entry.key === key && !Option.exists(Option.fromUndefinedOr(part.resources[name]), (shown) => shown._tag === "Ready" && shown.value === raw))
      .map(([name, read]) => [name, boundResource(read.asked, { _tag: "Ready", value: raw })] as const)
    const resources = arrived.length ? { ...part.resources, ...Object.fromEntries(arrived) } : part.resources
    const plan = plans.get(part.params)
    if (part.key === key && !Object.is(part.data, data) && plan && plan.owner === owner) {
      const changed = { ...part, data, resources }
      const update = plan.apply(changed)
      return Option.some({ part: { ...changed, resources: update.resources }, jobs: update.jobs })
    }
    return Option.map(Option.liftPredicate({ ...part, resources }, () => arrived.length > 0), (part) => ({ part, jobs: [] }))
  }

  const onChange = Effect.fn("Router.onChange")(function*(key: string) {
    for (const held of Option.toArray(store.peek(key))) {
      // What the screen shows of it: with the optimistic changes still pending over this
      // very value, which a screen just drawn catches up with too.
      const data = yield* shownOver(key, held.data)
      const shown = now().screen
      const url = new URL(shown.href, backend.currentUrl())
      const plans = new Map<object, BindingUpdate>()
      const preparePart = Effect.fnUntraced(function*(part: Part, page: Option.Option<ScreenId>) {
        if (part.key !== key || Object.is(part.data, data)) return
        for (const owner of Option.toArray(liveOwner(part))) {
          plans.set(part.params, yield* planBindings(owner, url, page, data, constFalse))
        }
      })
      for (const part of layoutsOf(shown)) yield* preparePart(part, Option.none())
      for (const part of Option.toArray(pageOf(shown))) yield* preparePart(part, Option.some(part.screenId))
      yield* modify(({ screen }): Changed<ReadonlyArray<Effect.Effect<void>>> => {
        if (!hasLayouts(screen) || !Option.exists(store.peek(key), (latest) => Object.is(latest.data, held.data))) return [[], Option.none()]
        const layouts = screen.layouts.map((layout) => ({ layout, change: told(layout, key, data, held.data, plans) }))
        const page = Option.flatMap(pageOf(screen), (page) => told(page, key, data, held.data, plans))
        const changes = [...layouts.flatMap(({ change }) => Option.toArray(change)), ...Option.toArray(page)]
        if (!changes.length) return [[], Option.none()]
        return [changes.flatMap(({ jobs }) => jobs), Option.some({ screen: {
          ...Option.match(page, { onNone: () => screen, onSome: ({ part }) => part }),
          layouts: layouts.map(({ layout, change }) => Option.match(change, { onNone: () => layout, onSome: ({ part }) => part })),
        } })]
      }, startJobs)
    }
  }, Effect.scoped)
  // An asynchronous argument encoder for one key must not block subsequent writes
  // (including a newer value for that key). Screen work starts immediately.
  const followChange = (key: string) => FiberSet.run(screenFibers, onChange(key).pipe(Effect.catchCause(reportDrawFailure)))
  /** Tells a screen just committed of what its keys hold now: its data, its layouts'
   * and its resources'. A key that did not change since it was read changes nothing. */
  const catchUp = (screen: ScreenData) => {
    const parts: ReadonlyArray<Part> = [...Option.toArray(pageOf(screen)), ...layoutsOf(screen)]
    const keys = new Set(parts.flatMap((part) => [part.key, ...boundKeys(part)]))
    return Effect.forEach(keys, followChange, { discard: true })
  }
  /** What each part on screen shows now: its own key and those its resources are bound to. */
  const shownNow = (): ReadonlyArray<Shown> => {
    const screen = now().screen
    return [...Option.toArray(pageOf(screen)), ...layoutsOf(screen)].map((part) => ({
      params: part.params, keys: new Set([part.key, ...boundKeys(part)]),
    }))
  }
  const visibleKeys = () => {
    const screen = now().screen
    return [...Option.toArray(pageOf(screen)), ...layoutsOf(screen)].flatMap((part) => [part.key, ...boundKeys(part)])
  }
  const changes = yield* store.changes
  yield* Effect.forkIn(detached(Effect.forever(Effect.flatMap(PubSub.take(changes), (key) => Effect.andThen(arrived(key), followChange(key))))), scope)
  // A key made old by anyone (a query's `invalidate`): what the screen shows of it
  // loads again now, behind it, and its change reaches the screen in place. The keys
  // one expiry made old together (an action's layout and page, say) are one batch:
  // the screen loads again once for all of them. A key made old after that refresh
  // started is another batch, with its own refresh, so a later save is never lost.
  const visibleKey = (key: string) => {
    const screen = now().screen
    const parts: ReadonlyArray<Part> = [...Option.toArray(pageOf(screen)), ...layoutsOf(screen)]
    return parts.some((part) => part.key === key || boundKeys(part).includes(key))
  }
  yield* store.retainWhile(visibleKey)
  // A navigation may already have read its destination while a layout, import or
  // browser commit is still pending. It hears the keys made old meanwhile, each batch
  // at the turn it was heard: a read it received before that turn is older.
  const turns = MutableRef.make(0)
  /** The turn now: what a navigation stamps a read it received with. */
  const turn = () => MutableRef.incrementAndGet(turns)
  const madeOld = yield* PubSub.unbounded<ExpiredBefore>()
  /** The keys made old from now on, for as long as the scope lasts. */
  const listenBeforeCommit = PubSub.subscribe(madeOld)
  const next = PubSub.takeAll(yield* store.expirations)
  const released = Effect.flatMap(next, (batch) => Effect.forEach(batch, (event) =>
    Effect.map(expired(event.keys), (pending) => ({ ...event, keys: [...event.keys, ...pending] }))))
  const tellCommitting = (batch: ReadonlyArray<{ readonly keys: ReadonlyArray<string> }>) =>
    Effect.suspend(() => {
      // What the screen showed as the batch was heard, with it.
      const shown = shownNow()
      return PubSub.publishAll(madeOld, batch.map(({ keys }) => ({ keys, turn: turn(), shown })))
    })
  const refreshBatch = Effect.flatMap(released, (batch) => {
    // What the screen shows of it is judged as the batch is heard, before anyone else runs.
    const visible = batch.filter((event) => event.keys.some(visibleKey))
    // Only what was made old and is on screen loads again, each key once, whoever
    // made it old (an action's `invalidates`, a query's `invalidate`, a changed input):
    // what was made old on purpose, past what HTTP caches hold of it.
    const keys = new Set(visible.flatMap((event) => event.keys))
    const refresh = Effect.when(
      Effect.forkIn(refreshBehind(keys, visible.some((event) => event.cause === "explicit")), generation().scope),
      Effect.succeed(visible.length > 0),
    )
    return Effect.andThen(tellCommitting(batch), refresh)
  }).pipe(Effect.catchCause(reportBackground("A key made old could not be loaded again")))
  yield* Effect.forkIn(detached(Effect.forever(refreshBatch)), scope)

  return { catchUp, visibleKey, visibleKeys, listenBeforeCommit, turn, refreshBehind }
})

export type Following = Effect.Success<ReturnType<typeof make>>

/** What a part on screen shows: its own key and those its resources are bound to. */
export interface Shown {
  readonly params: object
  readonly keys: ReadonlySet<string>
}

/** Keys made old, the turn they were heard at, and what the screen showed then. */
export interface ExpiredBefore {
  readonly keys: ReadonlyArray<string>
  readonly turn: number
  readonly shown: ReadonlyArray<Shown>
}

/** The screen following what its keys hold: every change reaches what shows it. */
export class ScreenFollowing extends Context.Service<ScreenFollowing, Following>()("effect-router/router/ScreenFollowing") {}

export const layer = Layer.effect(ScreenFollowing, make())
