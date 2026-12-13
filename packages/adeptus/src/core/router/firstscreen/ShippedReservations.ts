import { Array as Arr, Effect, Match, Option } from "effect"
import { constTrue } from "effect/Function"
import { LoadFailed } from "../../errors"
import type { DataKey, RouteId } from "../../Ids"
import { allowsNoStore, readsOnServer, type AnyRouteQuery } from "../../query/RouteQuery"
import type { StoreShape } from "../../store/Store"
import { missing, type Arrival, type LateDecision, type Received } from "./Arrival"
import * as Late from "./LateReservation"

export type { Take } from "./LateReservation"

/** Index only pending keys. Reader effects capture their reservation before
 * the screen starts any jobs. A later navigation cannot look up a spent answer. */
export const make = (
  store: Pick<StoreShape, "version" | "expire" | "snapshot">,
  take: Late.Take,
  onSettled: (info: Late.LateSettledInfo) => Effect.Effect<void> = () => Effect.void,
) => {
  const reserved = new Map<DataKey, Late.Reservation>()
  const reserve = Effect.fnUntraced(function*(key: DataKey, query: string, mine: Effect.Effect<boolean> = Effect.succeed(true)) {
    const current = (): boolean => reserved.get(key) === reservation
    const release = () => current() && reserved.delete(key)
    const reservation = yield* Late.make({ key, query, store, mine, current, release, take, onSettled })
    reserved.set(key, reservation)
  })
  const reservationOf = (key: DataKey, query: string) =>
    Option.filter(Option.fromUndefinedOr(reserved.get(key)), reservation => reservation.query === query)
  const isReserved = (key: DataKey, query: string) => Option.isSome(reservationOf(key, query))
  const arrive = (key: DataKey, received: Received) => Effect.suspend(() =>
    Option.match(reservationOf(key, received.entry.query), {
      onNone: () => Effect.void,
      onSome: reservation => reservation.arrive(received),
    }))
  // EOF wakes only keys still waiting for a frame. A decoder may still be running.
  const releaseReserved = Effect.suspend(() =>
    Effect.forEach(reserved.values(), reservation => reservation.close, { discard: true }))
  const releaseExpired = (keys: ReadonlyArray<string>) =>
    Effect.map(Effect.forEach(reserved, ([key, reservation]) =>
      Effect.map(reservation.expire(keys), hit => Option.liftPredicate(key, () => hit))), Arr.getSomes)
  const releaseUnused = Effect.suspend(() =>
    Effect.forEach(reserved.values(), reservation => reservation.releaseUnused, { discard: true }))
  const hasReservations = () => reserved.size > 0
  const endReservations = Effect.suspend(() =>
    Effect.forEach(reserved.values(), reservation => reservation.cancel, { discard: true }))
  const supersede = (key: DataKey, asked: AnyRouteQuery) => Effect.suspend(() =>
    Option.match(reservationOf(key, asked.source.definition.name), {
      onNone: () => Effect.void,
      onSome: reservation => Effect.asVoid(reservation.expire([key])),
    }))

  /** A pending private answer hides only the value it may revoke.
   * A newer local write remains visible even if the server is still reading. */
  const blocksPrevious = (key: DataKey, asked: AnyRouteQuery, raw: unknown) =>
    allowsNoStore(asked) && Option.exists(reservationOf(key, asked.source.definition.name), reservation =>
      Option.exists(store.snapshot(key, raw), stamp => stamp.version === reservation.version))

  const bindShipped = (key: DataKey, asked: AnyRouteQuery, routeId: RouteId, bound: () => boolean = constTrue): Effect.Effect<Arrival> =>
    Option.match(Option.filter(reservationOf(key, asked.source.definition.name), () => readsOnServer(asked)), {
      onNone: () => Effect.succeed(missing),
      onSome: reservation => Effect.map(reservation.bind(asked, bound), (result: LateDecision) => Match.value(result).pipe(
        Match.tag("Failed", ({ error }): Arrival => ({ _tag: "Failed", error: new LoadFailed({ routeId, error }) })),
        Match.orElse((arrival): Arrival => arrival),
      )),
    })
  return { reserve, arrive, hasReservations, releaseUnused, isReserved, blocksPrevious, supersede, releaseReserved, releaseExpired, endReservations, bindShipped }
}
