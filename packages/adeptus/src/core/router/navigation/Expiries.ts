import { Boolean as Bool, Context, Effect, Layer, MutableRef, Option, PubSub, Scope } from "effect"
import type { Expiration } from "../../journal/Operations"
import { ExpiriesHeard } from "../resources/ExpiredKeys"
import type { ExpiredBefore } from "../resources/ExpiredKeys"
import { Refresh, Refreshing } from "../resources/Refresh"
import { Lifetimes } from "../session/Generations"
import type { Found } from "../screen/State"
import { matchOf } from "../screen/Matches"

// What of a navigation's destination was made old while it was being decided: each
// read received at the turn it was received, and those made old after that and not yet
// shown, loaded again past HTTP caches once it shows them.

/** What of one destination's levels was made old while it was decided. */
export interface Expiries {
  /** A read of the destination received now. */
  readonly receive: (key: string) => void
  /** Listens while the scope lasts. Each batch is judged against the screen as it was
   * when it was heard. */
  readonly listen: () => Effect.Effect<void, never, Scope.Scope>
  /** Once the destination shows: what was made old meanwhile is loaded again behind it. */
  readonly catchExpired: Effect.Effect<void>
}

export const make = Effect.fnUntraced(function*() {
  const heard = yield* ExpiriesHeard
  const { refreshBehind } = yield* Refreshing
  const { generation } = yield* Lifetimes
  /** What of a destination's levels was made old while it was decided. */
  return (branch: ReadonlyArray<Found>): Expiries => {
  const received = new Map<string, number>()
  const expired = new Set<string>()
  const causes: Array<Expiration> = []
  const takeIn = (events: ReadonlyArray<ExpiredBefore>) => Effect.sync(() => {
    for (const { keys, turn, shown, operation } of events) {
      for (const key of keys) {
        const showing = branch.some((at) => shown.some((part) => part.match === matchOf(at) && part.keys.has(key)))
        Bool.match((received.get(key) ?? turn) < turn && !showing, {
          onFalse: () => {},
          onTrue: () => {
            expired.add(key)
            operation && causes.push({ keys: [key], operation })
          },
        })
      }
    }
  })
  const drain = (expiries: PubSub.Subscription<ExpiredBefore>) =>
    Effect.flatMap(PubSub.takeUpTo(expiries, Number.MAX_SAFE_INTEGER), takeIn)
  // The keys made old while some scope of this navigation listens; what one heard is
  // taken in before it stops listening.
  const listening = MutableRef.make(Option.none<PubSub.Subscription<ExpiredBefore>>())

  /** A read of the destination received now. */
  const receive = (key: string): void => {
    received.set(key, heard.turn())
  }

  /** Listens while the scope lasts. Each batch is judged against the screen as it was
   * when it was heard. */
  const listen = () =>
    Effect.flatMap(heard.listenBeforeCommit, (expiries) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          MutableRef.set(listening, Option.some(expiries))
        }),
        () => Effect.andThen(drain(expiries), Effect.sync(() => MutableRef.set(listening, Option.none()))),
      ))

  /** Once the destination shows: what was made old meanwhile is loaded again behind it. */
  const catchExpired: Effect.Effect<void> = Effect.andThen(
    Effect.suspend(() => Option.match(MutableRef.get(listening), { onNone: () => Effect.void, onSome: drain })),
    Effect.suspend(() => Bool.match(expired.size > 0, {
      onFalse: () => Effect.void,
      onTrue: () => {
        const keys = new Set(expired)
        const batch = causes.splice(0)
        expired.clear()
        return Effect.asVoid(Effect.forkIn(refreshBehind(Refresh.Keys({ keys, force: true, batch })), generation().scope))
      },
    })),
  )

  return { receive, listen, catchExpired }
  }
})

/** What of each destination was made old while it was being decided. */
export class DestinationExpiries extends Context.Service<DestinationExpiries, {
  /** What of a destination's levels was made old while it was decided. */
  readonly forBranch: (branch: ReadonlyArray<Found>) => Expiries
}>()("adeptus/router/DestinationExpiries") {}

export const layer = Layer.effect(DestinationExpiries, Effect.map(make(), (forBranch) => ({ forBranch })))
