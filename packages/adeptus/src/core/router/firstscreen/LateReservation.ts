import type { Reservation as CacheReservation } from "../../cache/CachePort"
import { tagOf } from "../../query/Key"
import { Exit, Scope, Boolean as Bool, Clock, Deferred, Effect, Match, Option, Ref } from "effect"
import { elapsedMillis } from "../../effect/Elapsed"
import type { DataKey } from "../../Ids"
import type { LateEntryOutcome, LateEntrySettled } from "../../journal/Event"
import { allowsNoStore, sameQueryContract, sameQueryData, type AnyRouteQuery } from "../../query/RouteQuery"
import type { StoreShape } from "../../store/Store"
import { queryTags } from "../reads/Queries"
import { scheduledRead, missing, type LateDecision, type Received } from "./Arrival"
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
    readonly reservation: CacheReservation
    readonly current: () => boolean
    readonly active: Effect.Effect<boolean>
  },
) => Effect.Effect<LateDecision>

interface Options {
  readonly owner: Scope.Scope
  readonly key: DataKey
  readonly query: string
  readonly store: Pick<StoreShape, "reserve" | "expire">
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
  readonly bind: (
    asked: AnyRouteQuery,
    bound: () => boolean,
    fallback?: (waiting: (query: AnyRouteQuery) => boolean) => Effect.Effect<void>,
  ) => Effect.Effect<LateDecision>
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
  owner,
  key,
  query,
  store,
  mine,
  current,
  release,
  take,
  onSettled,
}: Options): Effect.fn.Return<Reservation, import("../../cache/CacheStorage").CacheStorageError> {
  const scope = yield* Scope.fork(owner)
  const close = Scope.close(scope, Exit.void)
  const reservation = yield* store.reserve(key, { tags: [tagOf(query)] }).pipe(
    Scope.provide(scope),
    Effect.onError(() => close),
  )
  const { version } = reservation
  const finish = Effect.andThen(Effect.sync(release), close)
  const start = yield* Clock.monotonicTimeNanos
  const inputs = Inputs.make(key, query)
  const arrived = yield* Deferred.make<Option.Option<Received>>()
  // A frame and the readers excluded by its contract can independently need
  // a client read. Neither may retire bindings in the other group.
  const shared = yield* Ref.make(false)
  const excluded = yield* Ref.make(false)
  const canceled = yield* Deferred.make<LateDecision>()
  const requested = yield* Deferred.make<Request>()

  const settle = (answer: Option.Option<Received>, outcome: LateEntryOutcome, details: Details = {}) =>
    Effect.flatMap(Deferred.succeed(arrived, answer), (won) =>
      Bool.match(won, {
        onFalse: () => Effect.void,
        onTrue: () =>
          Effect.gen(function* () {
            yield* Effect.when(finish, Effect.succeed(Option.isNone(answer)))
            const now = yield* Clock.monotonicTimeNanos
            yield* onSettled({ key, query, outcome, ...details, millis: elapsedMillis(start, now) })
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
      return Effect.andThen(finish, Effect.andThen(Deferred.succeed(canceled, result), settle(Option.none(), outcome)))
    })
  const invalidate = cancel(scheduledRead, "expired")
  // An input discovered after the original expiry batch needs a new
  // notification under this resource's own key.
  const expireBinding = Effect.as(
    Effect.when(Effect.andThen(invalidate, store.expire([key])), Effect.sync(current)),
    scheduledRead,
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
    const valid = yield* reservation.check.pipe(Effect.orElseSucceed(() => false))
    return yield* Bool.match(valid && current(), {
      onTrue: () => take({ ...request, key, reservation, current, active }),
      onFalse: () => Effect.succeed(missing),
    })
  })
  const decision = yield* Effect.cached(Effect.raceFirst(adopt, Deferred.await(canceled)).pipe(Effect.ensuring(finish)))
  const bind = (
    asked: AnyRouteQuery,
    bound: () => boolean,
    fallback?: (waiting: (query: AnyRouteQuery) => boolean) => Effect.Effect<void>,
  ) => {
    readers.push({ asked, bound })
    const request = Effect.fnUntraced(function* (
      dispatched: Ref.Ref<boolean>,
      matches: (query: AnyRouteQuery) => boolean,
    ) {
      if (yield* Deferred.isDone(canceled)) return yield* Deferred.await(canceled)
      if (!fallback || !bound()) return missing
      if (!(yield* Ref.getAndSet(dispatched, true)))
        yield* fallback((query) => matches(query) && readers.some((reader) => reader.asked === query && reader.bound()))
      return scheduledRead
    })
    return Effect.gen(function* () {
      if (inputs.observe(queryTags(asked))) return yield* expireBinding
      const frame = yield* Deferred.await(arrived)
      if (Option.isNone(frame)) return yield* request(shared, () => true)

      const received = frame.value
      const privateFrame = received.entry.result._tag === "Once"
      if (!bound() || (privateFrame && !allowsNoStore(asked))) {
        if (!hasReader(privateFrame)) yield* finish
        return yield* request(excluded, (query) => !allowsNoStore(query))
      }
      if (inputs.invalidated(received)) return yield* expireBinding
      yield* Deferred.succeed(requested, { asked, received })
      const first = yield* Deferred.await(requested)
      const compatible = Match.value(received.entry.result).pipe(
        Match.tag("Failure", () => sameQueryContract),
        Match.orElse(() => sameQueryData),
      )
      const accepts = (query: AnyRouteQuery) =>
        (!privateFrame || allowsNoStore(query)) && compatible(first.asked.source.definition, query.source.definition)
      if (!accepts(asked)) return yield* request(excluded, (query) => !accepts(query))

      const answer = yield* decision
      if (yield* Deferred.isDone(canceled)) return yield* Deferred.await(canceled)
      if (answer._tag === "Missing") return yield* request(shared, accepts)
      return answer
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
