import { Array as Arr, Boolean as Bool, Clock, Deferred, Effect, Match, MutableRef, Option, Schema } from "effect"
import { LoadError, LoadFailed } from "../../errors"
import type { RouteId } from "../../Ids"
import type { LateEntryOutcome } from "../../journal/Event"
import { tagOf, type Metadata } from "../../query/Query"
import { sameQueryContract, sameQueryData, type AnyRouteQuery } from "../../query/RouteQuery"
import type { InitialDatum, ShippedEntry } from "../../ServerPayload"
import { Lifetime, type StoreShape } from "../../store/Store"
import { queryTags } from "../reads/Queries"

/** What the server's pending resource supplied to its mounted binding. */
export const Arrival = Schema.Union([
  Schema.TaggedStruct("Missing", {}),
  // A no-cache response already answered this request. Its next read
  // revalidates even when the screen was restored from history.
  Schema.TaggedStruct("Adopted", { staleOnArrival: Schema.optionalKey(Schema.Literal(true)) }),
  Schema.TaggedStruct("Expired", {}),
  Schema.TaggedStruct("Delivered", { value: Schema.Unknown, lifetime: Lifetime, at: Schema.Number, staleOnArrival: Schema.optionalKey(Schema.Literal(true)) }),
  Schema.TaggedStruct("Failed", { error: LoadError }),
]).pipe(Schema.toTaggedUnion("_tag"))
export type Arrival = typeof Arrival.Type
export const missing = { _tag: "Missing" } as const
/** no-cache and staleTime: 0 supply an answer for this read but no freshness
 * for the next. A finite stale-while-revalidate window still needs a read. */
export const staleByDesign = ({ lifetime, becameStale }: Pick<InitialDatum, "lifetime" | "becameStale">) =>
  !becameStale && lifetime?.freshFor === 0 && lifetime.usableFor === null
export const firstRead = (entry: ShippedEntry): { readonly staleOnArrival?: true } =>
  staleByDesign(entry) ? { staleOnArrival: true } : {}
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
  readonly settle: (outcome: LateEntryOutcome) => Effect.Effect<void>
  readonly read: (asked: AnyRouteQuery) => Effect.Effect<LateDecision>
}

export interface LateSettledInfo {
  readonly key: string
  readonly query: string
  readonly outcome: LateEntryOutcome
  readonly millis: number
}

export const make = (
  store: Pick<StoreShape, "version" | "expire">,
  take: (key: string, asked: AnyRouteQuery, received: Received, version: string, current: () => boolean) => Effect.Effect<LateDecision>,
  onSettled: (info: LateSettledInfo) => Effect.Effect<void> = () => Effect.void,
) => {
  const reserved = new Map<string, Reservation>()
  const reserve = Effect.fnUntraced(function*(key: string, query: string) {
    const version = yield* store.version(key)
    const reservedAt = yield* Clock.currentTimeMillis
    const settled = MutableRef.make(false)
    const settle = (outcome: LateEntryOutcome): Effect.Effect<void> =>
      Effect.suspend(() =>
        Bool.match(MutableRef.get(settled), {
          onTrue: () => Effect.void,
          onFalse: () => {
            MutableRef.set(settled, true)
            return Effect.flatMap(Clock.currentTimeMillis, (now) =>
              onSettled({ key, query, outcome, millis: Math.max(0, now - reservedAt) }))
          },
        }))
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
    const cancel = (result: LateDecision, outcome: LateEntryOutcome) => Effect.suspend(() => {
      release()
      return Effect.asVoid(
        Effect.andThen(
          Effect.andThen(Deferred.succeed(canceled, result), Deferred.succeed(arrived, Option.none())),
          settle(outcome),
        ),
      )
    })
    // A tag or dependency first identified after its expiry was absent from the
    // original batch. Reissue the expiry once, now under the binding's own key.
    const expireBinding = Effect.suspend(() => Bool.match(current(), {
      onTrue: () => Effect.as(Effect.andThen(cancel(expiredRead, "expired"), store.expire([key])), expiredRead),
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
      query, arrived, settle, cancel: cancel(missing, "released"),
      expire: (keys) => Effect.suspend(() => {
        for (const name of keys) expired.add(name)
        return Bool.match(keys.some((name) => names.has(name)), {
          onTrue: () => Effect.as(cancel(expiredRead, "expired"), true),
          onFalse: () => Effect.succeed(false),
        })
      }),
      read: Effect.fnUntraced(function*(asked) {
        if (observe(queryTags(asked))) return yield* expireBinding
        const arrival = yield* Deferred.await(arrived)
        if (yield* Deferred.isDone(canceled)) return yield* Deferred.await(canceled)
        const filtered = Option.filter(arrival, current)
        if (Option.isNone(filtered)) return missing
        const received = filtered.value
        if (observe(received.entry.builtFrom ?? [])) return yield* expireBinding
        const reader = asked.source.definition
        // A reader of other data, or (for a failure) of another error contract, than
        // the first one this entry was handed to is not handed it.
        const foreign = Option.exists(MutableRef.get(contract), (prior) =>
          !sameQueryData(reader, prior) || (received.entry.result._tag === "Failure" && !sameQueryContract(reader, prior)))
        if (foreign) return missing
        MutableRef.set(contract, Option.some(reader))
        yield* Deferred.succeed(requested, Effect.flatMap(store.version(key), (now) =>
          Bool.match(now === version && current(), {
            onTrue: () => take(key, asked, received, version, current),
            onFalse: () => Effect.succeed<LateDecision>(missing),
          })))
        const result = yield* decision
        if (yield* Deferred.isDone(canceled)) return yield* Deferred.await(canceled)
        return result
      }),
    }
    reserved.set(key, reservation)
  })
  /** The reservation of `key`, while it is for `query`. */
  const reservationOf = (key: string, query: string) =>
    Option.filter(Option.fromUndefinedOr(reserved.get(key)), (reservation) => reservation.query === query)
  const arrive = (key: string, received: Received) => Effect.suspend(() =>
    Option.match(reservationOf(key, received.entry.query), {
      onNone: () => Effect.void,
      onSome: (reservation) =>
        Effect.flatMap(Deferred.succeed(reservation.arrived, Option.some(received)), (accepted) =>
          Bool.match(accepted, { onTrue: () => reservation.settle("arrived"), onFalse: () => Effect.void })),
    }))
  // End-of-stream releases only entries that never arrived. Received entries
  // may still have a live decoder or a reader about to mount.
  const releaseReserved = Effect.suspend(() =>
    Effect.forEach(reserved, ([key, reservation]) =>
      Effect.flatMap(Deferred.succeed(reservation.arrived, Option.none()), (released) =>
        Bool.match(released, {
          onFalse: () => Effect.void,
          onTrue: () => {
            if (reserved.get(key) === reservation) reserved.delete(key)
            return reservation.settle("released")
          },
        })), { discard: true }))
  const releaseExpired = (keys: ReadonlyArray<string>) =>
    Effect.map(Effect.forEach(reserved, ([key, reservation]) =>
      Effect.map(reservation.expire(keys), (hit) => Option.liftPredicate(key, () => hit))), Arr.getSomes)
  const endReservations = Effect.suspend(() => Effect.forEach(reserved.values(), (reservation) => reservation.cancel, { discard: true }))
  const awaitShipped = Effect.fn("Router.awaitShipped")(function*(key: string, asked: AnyRouteQuery, routeId: RouteId, force = false): Effect.fn.Return<Arrival> {
    const reservation = reservationOf(key, asked.source.definition.name)
    // Only the mounted binding's reservation is superseded. Previous readers
    // receive Expired and leave the forced read to the shared refresh.
    if (force && Option.isSome(reservation)) {
      yield* reservation.value.expire([key])
      return missing
    }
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
