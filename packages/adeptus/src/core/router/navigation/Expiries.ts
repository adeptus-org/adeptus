import { Array as Arr, Context, Effect, Option, PubSub, Ref, Scope } from "effect"
import type { Expiration } from "../../journal/Operations"
import { ExpiriesHeard } from "../resources/ExpiredKeys"
import type { ExpiredBefore } from "../resources/ExpiredKeys"
import { Refresh, Refreshing } from "../resources/Refresh"
import { Lifetimes } from "../session/Generations"
import type { Found } from "../screen/State"
import { matchOf } from "../screen/Matches"
import * as Wiring from "../../effect/Wiring"

// What of a navigation's destination was made old while it was being decided: each
// read received at the turn it was received, and those made old after that and not yet
// shown, loaded again past HTTP caches once it shows them.

/** What of one destination's levels was made old while it was decided. */
export interface Expiries {
  /** A read of the destination received now. */
  readonly receive: (key: string) => Effect.Effect<void>
  /** Listens while the scope lasts. Each batch is judged against the screen as it was
   * when it was heard. */
  readonly listen: () => Effect.Effect<void, never, Scope.Scope>
  /** Once the destination shows: what was made old meanwhile is loaded again behind it. */
  readonly catchExpired: Effect.Effect<void>
}

/** One destination's account of what was made old: one value, changed in one step. */
interface Account {
  /** The turn each of its reads was received at, by key. */
  readonly received: ReadonlyMap<string, number>
  /** The keys made old after they were received, and not shown at the time. */
  readonly expired: ReadonlySet<string>
  /** Why, as the journal links the refresh to them. */
  readonly causes: ReadonlyArray<Expiration>
  /** The keys made old while some scope of this navigation listens; what one heard is
   * taken in before it stops listening. */
  readonly listening: Option.Option<PubSub.Subscription<ExpiredBefore>>
}

const empty: Account = { received: new Map(), expired: new Set(), causes: [], listening: /*#__PURE__*/ Option.none() }

/** The account with a batch of keys made old taken in, judged for this branch. */
const takenIn = (branch: ReadonlyArray<Found>, account: Account, events: ReadonlyArray<ExpiredBefore>): Account => {
  const old = events.flatMap(({ keys, turn, shown, operation }) =>
    keys
      .filter((key) => {
        const showing = branch.some((at) => shown.some((part) => part.match === matchOf(at) && part.keys.has(key)))
        return (account.received.get(key) ?? turn) < turn && !showing
      })
      .map((key) => ({ key, operation })),
  )
  return Arr.isArrayEmpty(old)
    ? account
    : {
        ...account,
        expired: new Set([...account.expired, ...old.map(({ key }) => key)]),
        causes: [
          ...account.causes,
          ...old.flatMap(({ key, operation }) =>
            Option.toArray(
              Option.map(Option.fromUndefinedOr(operation), (operation): Expiration => ({ keys: [key], operation })),
            ),
          ),
        ],
      }
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const heard = yield* ExpiriesHeard
  const { refreshBehind } = yield* Refreshing
  const { generation } = yield* Lifetimes
  /** What of a destination's levels was made old while it was decided. */
  return (branch: ReadonlyArray<Found>) =>
    Effect.map(Ref.make(empty), (account): Expiries => {
      const drain = (expiries: PubSub.Subscription<ExpiredBefore>) =>
        Effect.flatMap(PubSub.takeUpTo(expiries, Number.MAX_SAFE_INTEGER), (events) =>
          Ref.update(account, (now) => takenIn(branch, now, events)),
        )

      const receive = (key: string) =>
        Effect.suspend(() => {
          const turn = heard.turn()
          return Ref.update(account, (now) => ({ ...now, received: new Map([...now.received, [key, turn]]) }))
        })

      const listen = () =>
        Effect.flatMap(heard.listenBeforeCommit, (expiries) =>
          Effect.acquireRelease(
            Ref.update(account, (now) => ({ ...now, listening: Option.some(expiries) })),
            () =>
              Effect.andThen(
                drain(expiries),
                Ref.update(account, (now) => ({ ...now, listening: Option.none() })),
              ),
          ),
        )

      /** Takes what was made old out of the account, to be loaded again. */
      const taken = Ref.modify(
        account,
        (now) =>
          [
            { keys: now.expired, batch: now.causes },
            { ...now, expired: new Set<string>(), causes: [] },
          ] as const,
      )

      const catchExpired: Effect.Effect<void> = Effect.gen(function* () {
        const listening = (yield* Ref.get(account)).listening
        if (Option.isSome(listening)) yield* drain(listening.value)
        const { keys, batch } = yield* taken
        if (keys.size === 0) return
        yield* Effect.forkIn(refreshBehind(Refresh.Keys({ keys, force: true, batch })), generation().scope)
      })

      return { receive, listen, catchExpired }
    })
})

/** What of each destination was made old while it was being decided. */
export class DestinationExpiries
  extends /*#__PURE__*/ Context.Service<
    DestinationExpiries,
    {
      /** What of a destination's levels was made old while it was decided. */
      readonly forBranch: (branch: ReadonlyArray<Found>) => Effect.Effect<Expiries>
    }
  >()("adeptus/router/DestinationExpiries") {}

export const piece = /*#__PURE__*/ Wiring.piece(
  DestinationExpiries,
  /*#__PURE__*/ Effect.map(make(), (forBranch) => ({ forBranch })),
)
