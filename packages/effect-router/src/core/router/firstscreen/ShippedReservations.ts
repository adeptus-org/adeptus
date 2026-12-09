import { Array as Arr, Boolean as Bool, Deferred, Effect, Match, MutableRef, Option, Schema } from "effect"
import { LoadError, LoadFailed } from "../../errors"
import type { RouteId } from "../../Ids"
import { tagOf, type Metadata } from "../../query/Query"
import { sameQueryContract, sameQueryData, type AnyRouteQuery } from "../../query/RouteQuery"
import type { ShippedEntry } from "../../ServerPayload"
import { Lifetime, type StoreShape } from "../../store/Store"
import { queryTags } from "../reads/Queries"
import { orSettle, settled, settleWhen } from "../../effect/Settled"

/** What the server's pending resource supplied to its mounted binding. */
export const Arrival = Schema.Union([
  Schema.TaggedStruct("Missing", {}),
  Schema.TaggedStruct("Adopted", {}),
  Schema.TaggedStruct("Expired", {}),
  Schema.TaggedStruct("Delivered", { value: Schema.Unknown, lifetime: Lifetime, at: Schema.Number }),
  Schema.TaggedStruct("Failed", { error: LoadError }),
]).pipe(Schema.toTaggedUnion("_tag"))
export type Arrival = typeof Arrival.Type
export const missing = { _tag: "Missing" } as const
export const adopted = { _tag: "Adopted" } as const
const expiredRead = { _tag: "Expired" } as const

export interface Received {
  readonly entry: ShippedEntry
  readonly receivedAt: Option.Option<number>
}

/** Only the decoded query error is shared. Its route belongs to each reader. */
export type LateDecision = Exclude<Arrival, { readonly _tag: "Failed" }> | { readonly _tag: "Failed"; readonly error: unknown }

interface Reservation {
  readonly query: string
  readonly arrived: Deferred.Deferred<Option.Option<Received>>
  readonly expire: (keys: ReadonlyArray<string>) => Effect.Effect<boolean>
  readonly cancel: Effect.Effect<void>
  readonly read: (asked: AnyRouteQuery) => Effect.Effect<LateDecision>
}

export const make = (
  store: Pick<StoreShape, "version" | "expire">,
  take: (key: string, asked: AnyRouteQuery, received: Received, version: string, current: () => boolean) => Effect.Effect<LateDecision>,
) => {
  const reserved = new Map<string, Reservation>()
  const reserve = Effect.fnUntraced(function*(key: string, query: string) {
    const version = yield* store.version(key)
    const arrived = yield* Deferred.make<Option.Option<Received>>()
    const canceled = yield* Deferred.make<LateDecision>()
    const requested = yield* Deferred.make<Effect.Effect<LateDecision>>()
    const contract = MutableRef.make(Option.none<Metadata>())
    const active = MutableRef.make(Option.none<object>())
    const names = new Set([key, tagOf(query)])
    // The binding supplies its tags, and the network supplies its dependencies.
    // An expiry that arrived before either still applies to this reservation.
    const expired = new Set<string>()
    const current = () => reserved.get(key) === reservation
    /** Takes the reservation off the table, while it is still the one there. */
    const release = () => Bool.match(current(), { onTrue: () => reserved.delete(key), onFalse: () => false })
    const cancel = (result: LateDecision) => Effect.suspend(() => {
      release()
      return Effect.asVoid(Effect.andThen(Deferred.succeed(canceled, result), Deferred.succeed(arrived, Option.none())))
    })
    // A tag or dependency first identified after its expiry was absent from the
    // original batch. Reissue the expiry once, now under the binding's own key.
    const expireBinding = Effect.suspend(() => Bool.match(current(), {
      onTrue: () => Effect.as(Effect.andThen(cancel(expiredRead), store.expire([key])), expiredRead),
      onFalse: () => Effect.succeed(expiredRead),
    }))
    const decision = yield* Effect.cached(Effect.suspend(() => {
      const run = {}
      MutableRef.set(active, Option.some(run))
      return Effect.raceFirst(Effect.flatten(Deferred.await(requested)), Deferred.await(canceled))
        .pipe(Effect.ensuring(Effect.sync(() =>
          Option.exists(MutableRef.get(active), (latest) => latest === run) && release())))
    }))
    const observe = (more: ReadonlyArray<string>) => {
      for (const name of more) names.add(name)
      return more.some((name) => expired.has(name))
    }
    const reservation: Reservation = {
      query, arrived, cancel: cancel(missing),
      expire: (keys) => Effect.suspend(() => {
        for (const name of keys) expired.add(name)
        return Bool.match(keys.some((name) => names.has(name)), {
          onTrue: () => Effect.as(cancel(expiredRead), true),
          onFalse: () => Effect.succeed(false),
        })
      }),
      read: (asked) => settled(Effect.gen(function*() {
        const ifCanceled = Effect.flatMap(Deferred.isDone(canceled), (done) => settleWhen(done, () => Deferred.await(canceled)))
        yield* settleWhen(observe(queryTags(asked)), () => expireBinding)
        const arrival = yield* Deferred.await(arrived)
        yield* ifCanceled
        const received = yield* orSettle(Option.filter(arrival, current), () => Effect.succeed<LateDecision>(missing))
        yield* settleWhen(observe(received.entry.builtFrom ?? []), () => expireBinding)
        const reader = asked.source.definition
        // A reader of other data, or (for a failure) of another error contract, than
        // the first one this entry was handed to is not handed it.
        const foreign = Option.exists(MutableRef.get(contract), (prior) =>
          !sameQueryData(reader, prior) || (received.entry.result._tag === "Failure" && !sameQueryContract(reader, prior)))
        yield* settleWhen(foreign, () => Effect.succeed<LateDecision>(missing))
        MutableRef.set(contract, Option.some(reader))
        yield* Deferred.succeed(requested, Effect.flatMap(store.version(key), (now) =>
          Bool.match(now === version && current(), {
            onTrue: () => take(key, asked, received, version, current),
            onFalse: () => Effect.succeed<LateDecision>(missing),
          })))
        const result = yield* decision
        yield* ifCanceled
        return result
      })),
    }
    reserved.set(key, reservation)
  })
  /** The reservation of `key`, while it is for `query`. */
  const reservationOf = (key: string, query: string) =>
    Option.filter(Option.fromUndefinedOr(reserved.get(key)), (reservation) => reservation.query === query)
  const arrive = (key: string, received: Received) => Effect.suspend(() =>
    Option.match(reservationOf(key, received.entry.query), {
      onNone: () => Effect.void,
      onSome: (reservation) => Effect.asVoid(Deferred.succeed(reservation.arrived, Option.some(received))),
    }))
  // End-of-stream releases only entries that never arrived. Received entries
  // may still have a live decoder or a reader about to mount.
  const releaseReserved = Effect.suspend(() =>
    Effect.forEach(reserved, ([key, reservation]) => Effect.map(Deferred.succeed(reservation.arrived, Option.none()), (released) =>
      released && reserved.get(key) === reservation && reserved.delete(key)), { discard: true }))
  const releaseExpired = (keys: ReadonlyArray<string>) =>
    Effect.map(Effect.forEach(reserved, ([key, reservation]) =>
      Effect.map(reservation.expire(keys), (hit) => Option.liftPredicate(key, () => hit))), Arr.getSomes)
  const endReservations = Effect.suspend(() => Effect.forEach(reserved.values(), (reservation) => reservation.cancel, { discard: true }))
  const awaitShipped = Effect.fn("Router.awaitShipped")(function*(key: string, asked: AnyRouteQuery, routeId: RouteId): Effect.fn.Return<Arrival> {
    const reservation = reservationOf(key, asked.source.definition.name)
    const result = yield* Option.match(reservation, { onNone: () => Effect.succeed<LateDecision>(missing), onSome: (found) => found.read(asked) })
    // The query's decoded error becomes the reading route's own.
    return Match.value(result).pipe(
      Match.tag("Failed", ({ error }): Arrival => ({ _tag: "Failed", error: new LoadFailed({ routeId, error }) })),
      Match.orElse((arrival): Arrival => arrival),
    )
  })
  return { reserve, arrive, isReserved: (key: string, query: string) => Option.isSome(reservationOf(key, query)),
    releaseReserved, releaseExpired, endReservations, awaitShipped }
}
