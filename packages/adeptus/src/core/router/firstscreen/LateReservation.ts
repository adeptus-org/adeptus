import { Boolean as Bool, Clock, Deferred, Effect, Match, Option } from "effect"
import type { DataKey } from "../../Ids"
import type { LateEntryOutcome, LateEntrySettled } from "../../journal/Event"
import { allowsNoStore, sameQueryContract, sameQueryData, type AnyRouteQuery } from "../../query/RouteQuery"
import type { StoreShape } from "../../store/Store"
import { queryTags } from "../reads/Queries"
import { expiredRead, missing, type LateDecision, type Received } from "./Arrival"
import * as Inputs from "./ReservationInputs"

type Details = Pick<typeof LateEntrySettled.Type, "serverMillis" | "reason" | "once">
export type LateSettledInfo = Details & Pick<typeof LateEntrySettled.Type, "key" | "query" | "outcome" | "millis">
interface Request {
  readonly asked: AnyRouteQuery
  readonly received: Received
}
export type Take = (
  request: Request & {
    readonly key: DataKey
    readonly version: string
    readonly current: () => boolean
    readonly active: Effect.Effect<boolean>
  },
) => Effect.Effect<LateDecision>

interface Options {
  readonly key: DataKey
  readonly query: string
  readonly store: Pick<StoreShape, "version" | "expire">
  readonly mine: Effect.Effect<boolean>
  readonly current: () => boolean
  readonly release: () => void
  readonly take: Take
  readonly onSettled: (info: LateSettledInfo) => Effect.Effect<void>
}

/** One key has two lifetimes. Arrival settles the transport exactly once.
 * Decoding starts with the first compatible reader and is shared by all of
 * its siblings, including readers that start after a synchronous decode. */
/** One entry a render is still sending, reserved for whoever reads its key. */
export interface Reservation {
  readonly query: string
  /** The store's version of the key as it was reserved: an answer commits against it. */
  readonly version: string
  /** What a reader of the key is answered with, once the entry comes, ends or is given up. */
  readonly bind: (asked: AnyRouteQuery, bound: () => boolean) => Effect.Effect<LateDecision>
  /** The entry, as it came. */
  readonly arrive: (received: Received) => Effect.Effect<void>
  /** Keys made old: says whether this reservation's key was one of them. */
  readonly expire: (keys: ReadonlyArray<string>) => Effect.Effect<boolean>
  /** Gives the reservation up if nobody read it. */
  readonly releaseUnused: Effect.Effect<void>
  /** The render's stream ended without the entry. */
  readonly close: Effect.Effect<void>
  /** The session changed: the reservation is given up. */
  readonly cancel: Effect.Effect<void>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* ({
  key,
  query,
  store,
  mine,
  current,
  release,
  take,
  onSettled,
}: Options): Effect.fn.Return<Reservation> {
  const version = yield* store.version(key)
  const start = yield* Clock.currentTimeMillis
  const inputs = Inputs.make(key, query)
  const arrived = yield* Deferred.make<Option.Option<Received>>()
  const canceled = yield* Deferred.make<LateDecision>()
  const requested = yield* Deferred.make<Request>()

  const settle = (answer: Option.Option<Received>, outcome: LateEntryOutcome, details: Details = {}) =>
    Effect.flatMap(Deferred.succeed(arrived, answer), (won) =>
      Bool.match(won, {
        onFalse: () => Effect.void,
        onTrue: () =>
          Effect.gen(function* () {
            yield* Effect.when(Effect.sync(release), Effect.succeed(Option.isNone(answer)))
            const now = yield* Clock.currentTimeMillis
            yield* onSettled({ key, query, outcome, ...details, millis: Math.max(0, now - start) })
          }),
      }),
    )
  const arrive = (received: Received) => {
    const timing = { ...(received.serverMillis !== undefined && { serverMillis: received.serverMillis }) }
    return Match.value(received.entry.result).pipe(
      Match.tag("Omitted", ({ reason }) => settle(Option.none(), "omitted", { ...timing, reason })),
      Match.tag("Once", () => settle(Option.some(received), "arrived", { ...timing, once: true })),
      Match.orElse(() => settle(Option.some(received), "arrived", timing)),
    )
  }
  const cancel = (result: LateDecision, outcome: LateEntryOutcome) =>
    Effect.suspend(() => {
      release()
      return Effect.andThen(Deferred.succeed(canceled, result), settle(Option.none(), outcome))
    })
  const invalidate = cancel(expiredRead, "expired")
  // An input discovered after the original expiry batch needs a new
  // notification under this resource's own key.
  const expireBinding = Effect.as(
    Effect.when(Effect.andThen(invalidate, store.expire([key])), Effect.sync(current)),
    expiredRead,
  )
  const expire = (keys: ReadonlyArray<string>) =>
    Effect.map(
      Effect.when(
        invalidate,
        Effect.sync(() => inputs.expire(keys)),
      ),
      Option.isSome,
    )

  // These are the actual readers prepared for this screen. Recheck their
  // bindings after a suspended decode, before revoking a retained value.
  const readers: Array<{ readonly asked: AnyRouteQuery; readonly bound: () => boolean }> = []
  const hasReader = (privateFrame: boolean) =>
    readers.some((reader) => reader.bound() && (!privateFrame || allowsNoStore(reader.asked)))
  const active = Effect.map(mine, (same) => same && current() && hasReader(true))
  const releaseUnused = Effect.asVoid(
    Effect.when(
      cancel(missing, "released"),
      Effect.sync(() => !hasReader(false)),
    ),
  )

  const adopt = Effect.gen(function* () {
    const request = yield* Deferred.await(requested)
    const now = yield* store.version(key)
    return yield* Bool.match(now === version && current(), {
      onTrue: () => take({ ...request, key, version, current, active }),
      onFalse: () => Effect.succeed(missing),
    })
  })
  const decision = yield* Effect.cached(
    Effect.raceFirst(adopt, Deferred.await(canceled)).pipe(Effect.ensuring(Effect.sync(release))),
  )
  const share = Effect.fnUntraced(function* (asked: AnyRouteQuery, received: Received) {
    yield* Deferred.succeed(requested, { asked, received })
    const first = yield* Deferred.await(requested)
    const compatible = Match.value(received.entry.result).pipe(
      Match.tag("Failure", () => sameQueryContract),
      Match.orElse(() => sameQueryData),
    )
    return yield* Bool.match(compatible(first.asked.source.definition, asked.source.definition), {
      onTrue: () => decision,
      onFalse: () => Effect.succeed(missing),
    })
  })
  const receive = (asked: AnyRouteQuery, bound: () => boolean, received: Received) => {
    const privateFrame = received.entry.result._tag === "Once"
    const eligible = bound() && (!privateFrame || allowsNoStore(asked))
    return Bool.match(eligible, {
      onFalse: () =>
        Effect.as(
          Effect.when(
            Effect.sync(release),
            Effect.sync(() => !hasReader(privateFrame)),
          ),
          missing,
        ),
      onTrue: () =>
        Bool.match(inputs.invalidated(received), {
          onTrue: () => expireBinding,
          onFalse: () => share(asked, received),
        }),
    })
  }
  const bind = (asked: AnyRouteQuery, bound: () => boolean) => {
    readers.push({ asked, bound })
    return Effect.gen(function* () {
      const answer = yield* Bool.match(inputs.observe(queryTags(asked)), {
        onTrue: () => expireBinding,
        onFalse: () =>
          Effect.flatMap(
            Deferred.await(arrived),
            Option.match({
              onNone: () => Effect.succeed(missing),
              onSome: (received) => receive(asked, bound, received),
            }),
          ),
      })
      return yield* Bool.match(yield* Deferred.isDone(canceled), {
        onTrue: () => Deferred.await(canceled),
        onFalse: () => Effect.succeed(answer),
      })
    })
  }
  return {
    query,
    version,
    bind,
    arrive,
    expire,
    releaseUnused,
    close: settle(Option.none(), "released"),
    cancel: cancel(missing, "released"),
  }
})
