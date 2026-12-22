import { Boolean as Bool, Context, Effect, MutableRef, PubSub, Scope } from "effect"
import { expiredAtOf, originOf } from "../../cache/Invalidation"
import { fromPorts } from "../../store/Store"
import { detached } from "../../effect/services"
import { reportBackground } from "../Background"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { Lifetimes } from "../session/Generations"
import { Refresh, Refreshing } from "./Refresh"
import { ScreenRefresh } from "./Refreshes"
import { KeysShown } from "./KeysShown"
import type { Shown } from "./KeysShown"
import type { Batch, Expiration } from "../../journal/Operations"
import { JournalWriter } from "../../journal/Writer"
import * as Wiring from "../../effect/Wiring"

// The keys made old: what the screen shows of them loads again behind it, and every
// navigation still being decided hears them, each batch at its turn.

/** Keys made old, the turn they were heard at, and what the screen showed then. */
export interface ExpiredBefore extends Expiration {
  readonly turn: number
  readonly shown: ReadonlyArray<Shown>
}

/** The keys made old, as the navigations still being decided hear them. */
export interface Expired {
  /** The keys made old from now on, for as long as the scope lasts. */
  readonly listenBeforeCommit: Effect.Effect<PubSub.Subscription<ExpiredBefore>, never, Scope.Scope>
  /** The turn now: what a navigation stamps a read it received with. */
  readonly turn: () => number
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { owner, visibleKey, shownNow } = yield* KeysShown
  const { refreshBehind } = yield* Refreshing
  const { releaseExpired: expired } = yield* ShippedAnswers
  const journal = yield* JournalWriter
  const { generation } = yield* Lifetimes
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  // A key made old by anyone (a query's `invalidate`): what the screen shows of it
  // loads again now, behind it, and its change reaches the screen in place. The keys
  // one expiry made old together (an action's layout and page, say) are one batch:
  // the screen loads again once for all of them. A key made old after that refresh
  // started is another batch, with its own refresh, so a later save is never lost.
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
  const released = Effect.flatMap(next, (batch) =>
    Effect.forEach(batch, (event) =>
      Effect.gen(function* () {
        const operation = yield* journal.operations.expiration(event)
        const origin = originOf(event)
        return yield* Effect.map(expired(event.keys), (pending) => ({
          ...event,
          origin: origin instanceof ScreenRefresh ? origin : undefined,
          operation,
          expiredAt: expiredAtOf(event),
          keys: [...event.keys, ...pending],
        })).pipe(
          Effect.tap(({ cause, keys, requested }) =>
            journal.write({ _tag: "KeysExpired", cause, keys, ...(requested && { requested }) }),
          ),
          journal.operations.resume(operation),
        )
      }),
    ),
  )
  const tellCommitting = (batch: Batch) =>
    Effect.suspend(() => {
      // What the screen showed as the batch was heard, with it.
      const shown = shownNow()
      return PubSub.publishAll(
        madeOld,
        batch.map(({ keys, operation }) => ({ keys, operation, turn: turn(), shown })),
      )
    })
  const refreshBatch = Effect.flatMap(released, (batch) => {
    // What the screen shows of it is judged as the batch is heard, before anyone else runs.
    const visible = batch.filter((event) => event.keys.some(visibleKey))
    // Only what was made old and is on screen loads again, each key once, whoever
    // made it old (an action's `invalidates`, a query's `invalidate`, a changed input):
    // what was made old on purpose, past what HTTP caches hold of it.
    const keys = new Set(visible.flatMap((event) => event.keys))
    // A later expiry supersedes an earlier write's producer cutoff.
    const origin = visible.at(-1)?.origin
    const request = Bool.match(
      visible.some((event) => event.origin?.owner === owner),
      {
        onTrue: () => Refresh.Screen({ batch: visible, origin }),
        onFalse: () =>
          Refresh.Keys({ keys, force: visible.some((event) => event.cause === "explicit"), batch: visible, origin }),
      },
    )
    const refresh = Effect.when(
      Effect.forkIn(refreshBehind(request), generation().scope),
      Effect.succeed(visible.length > 0),
    )
    return Effect.andThen(tellCommitting(batch), refresh)
  }).pipe(Effect.catchCause(reportBackground("A key made old could not be loaded again")))
  yield* Effect.forkIn(detached(Effect.forever(refreshBatch)), scope)

  return ExpiriesHeard.of({ listenBeforeCommit, turn })
})

/** The keys made old, as the navigations still being decided hear them. */
export class ExpiriesHeard
  extends /*#__PURE__*/ Context.Service<ExpiriesHeard, Expired>()("adeptus/router/ExpiriesHeard") {}

export const piece = /*#__PURE__*/ Wiring.piece(ExpiriesHeard, make())
