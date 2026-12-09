import { Array as Arr, Deferred, Effect, MutableRef, Option, Schema } from "effect"
import { LoadError, LoadFailed } from "../errors"
import type { RouteId } from "../Ids"
import { tagOf, type Metadata } from "../Query"
import { sameQueryContract, sameQueryData, type AnyRouteQuery } from "../RouteQuery"
import type { ShippedEntry } from "../ServerPayload"
import { Lifetime, type StoreShape } from "../Store"
import { queryTags } from "./Loads"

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
    const contract = MutableRef.make<Metadata | undefined>(undefined)
    const active = MutableRef.make<object | undefined>(undefined)
    const names = new Set([key, tagOf(query)])
    // The binding supplies its tags, and the network supplies its dependencies.
    // An expiry that arrived before either still applies to this reservation.
    const expired = new Set<string>()
    const current = () => reserved.get(key) === reservation
    const cancel = (result: LateDecision) => Effect.suspend(() => {
      if (current()) reserved.delete(key)
      return Effect.asVoid(Effect.andThen(Deferred.succeed(canceled, result), Deferred.succeed(arrived, Option.none())))
    })
    // A tag or dependency first identified after its expiry was absent from the
    // original batch. Reissue the expiry once, now under the binding's own key.
    const expireBinding = Effect.suspend(() => {
      if (!current()) return Effect.succeed(expiredRead)
      return Effect.as(Effect.andThen(cancel(expiredRead), store.expire([key])), expiredRead)
    })
    const decision = yield* Effect.cached(Effect.suspend(() => {
      const run = {}
      MutableRef.set(active, run)
      return Effect.raceFirst(Effect.flatten(Deferred.await(requested)), Deferred.await(canceled))
        .pipe(Effect.ensuring(Effect.sync(() => {
          if (MutableRef.get(active) === run && current()) reserved.delete(key)
        })))
    }))
    const observe = (more: ReadonlyArray<string>) => {
      for (const name of more) names.add(name)
      return more.some((name) => expired.has(name))
    }
    const reservation: Reservation = {
      query, arrived, cancel: cancel(missing),
      expire: (keys) => Effect.suspend(() => {
        for (const name of keys) expired.add(name)
        if (keys.some((name) => names.has(name))) return Effect.as(cancel(expiredRead), true)
        return Effect.succeed(false)
      }),
      read: Effect.fnUntraced(function*(asked) {
        if (observe(queryTags(asked))) return yield* expireBinding
        const received = yield* Deferred.await(arrived)
        if (yield* Deferred.isDone(canceled)) return yield* Deferred.await(canceled)
        if (Option.isNone(received) || !current()) return missing
        if (observe(received.value.entry.builtFrom ?? [])) return yield* expireBinding
        const reader = asked.source.definition
        const prior = MutableRef.get(contract)
        if (prior && !sameQueryData(reader, prior)) return missing
        if (prior && received.value.entry.result._tag === "Failure" && !sameQueryContract(reader, prior)) return missing
        MutableRef.set(contract, reader)
        yield* Deferred.succeed(requested, Effect.flatMap(store.version(key), (now) => {
          if (now === version && current()) return take(key, asked, received.value, version, current)
          return Effect.succeed(missing)
        }))
        const result = yield* decision
        if (yield* Deferred.isDone(canceled)) return yield* Deferred.await(canceled)
        return result
      }),
    }
    reserved.set(key, reservation)
  })
  const arrive = (key: string, received: Received) => Effect.suspend(() => {
    const reservation = reserved.get(key)
    if (reservation?.query !== received.entry.query) return Effect.void
    return Effect.asVoid(Deferred.succeed(reservation.arrived, Option.some(received)))
  })
  // End-of-stream releases only entries that never arrived. Received entries
  // may still have a live decoder or a reader about to mount.
  const releaseReserved = Effect.suspend(() =>
    Effect.forEach(reserved, ([key, reservation]) => Effect.map(Deferred.succeed(reservation.arrived, Option.none()), (released) => {
      if (released && reserved.get(key) === reservation) reserved.delete(key)
    }), { discard: true }))
  const releaseExpired = (keys: ReadonlyArray<string>) =>
    Effect.map(Effect.forEach(reserved, ([key, reservation]) =>
      Effect.map(reservation.expire(keys), (hit) => Option.liftPredicate(key, () => hit))), Arr.getSomes)
  const endReservations = Effect.suspend(() => Effect.forEach(reserved.values(), (reservation) => reservation.cancel, { discard: true }))
  const awaitShipped = Effect.fn("Router.awaitShipped")(function*(key: string, asked: AnyRouteQuery, routeId: RouteId): Effect.fn.Return<Arrival> {
    const reservation = reserved.get(key)
    if (reservation?.query !== asked.source.definition.name) return missing
    const result = yield* reservation.read(asked)
    if (result._tag === "Failed") return { _tag: "Failed", error: new LoadFailed({ routeId, error: result.error }) }
    return result
  })
  return { reserve, arrive, isReserved: (key: string, query: string) => reserved.get(key)?.query === query,
    releaseReserved, releaseExpired, endReservations, awaitShipped }
}
