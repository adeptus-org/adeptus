import { Array as Arr, type Scope, Effect, Match, Option } from "effect"
import { LoadFailed } from "../../errors"
import type { DataKey, RouteId } from "../../Ids"
import { allowsNoStore, readsOnServer, type AnyRouteQuery } from "../../query/RouteQuery"
import type { StoreShape } from "../../store/Store"
import { missing, type Arrival, type LateDecision, type Received } from "./Arrival"
import * as Late from "./LateReservation"

export type { Take } from "./LateReservation"

/** The entries a render is still sending, each reserved for whoever reads its key
 * until it comes, ends or is given up. */
export interface Reservations {
  /** Reserves a key the render is still loading, for as long as `mine` holds. */
  readonly reserve: (key: DataKey, query: string, mine: Effect.Effect<boolean>) => Effect.Effect<void>
  /** An entry the render sent late, handed to its reservation. */
  readonly arrive: (key: DataKey, received: Received) => Effect.Effect<void>
  readonly hasReservations: () => boolean
  /** Gives up the reservations nobody read. */
  readonly releaseUnused: Effect.Effect<void>
  readonly isReserved: (key: DataKey, query: string) => boolean
  /** Whether a pending private answer hides this value, which it may revoke. */
  readonly blocksPrevious: (key: DataKey, asked: AnyRouteQuery, raw: unknown) => boolean
  /** A newer read of the key takes the reservation's place. */
  readonly supersede: (key: DataKey, asked: AnyRouteQuery) => Effect.Effect<void>
  /** The render's stream ended: every key still waiting is woken. */
  readonly releaseReserved: Effect.Effect<void>
  /** Keys made old: the reservations of those it held, given up; says which. */
  readonly releaseExpired: (keys: ReadonlyArray<string>) => Effect.Effect<Array<DataKey>>
  /** The session changed: every reservation is cancelled. */
  readonly endReservations: Effect.Effect<void>
  /** What a reader of a reserved key is answered with, once it comes. */
  readonly bindShipped: (
    key: DataKey,
    asked: AnyRouteQuery,
    routeId: RouteId,
    bound: () => boolean,
    fallback?: (waiting: (query: AnyRouteQuery) => boolean) => Effect.Effect<void>,
  ) => Effect.Effect<Arrival>
}

/** Index only pending keys. Reader effects capture their reservation before
 * the screen starts any jobs. A later navigation cannot look up a spent answer. */
export const make = (
  owner: Scope.Scope,
  store: Pick<StoreShape, "reserve" | "expire" | "snapshot" | "ports">,
  take: Late.Take,
  onSettled: (info: Late.LateSettledInfo) => Effect.Effect<void>,
): Reservations => {
  const reserved = new Map<DataKey, Late.Reservation>()
  const reserve = Effect.fnUntraced(
    function* (key: DataKey, query: string, mine: Effect.Effect<boolean>) {
      // Two partitions can have the same revision, including the empty one.
      const session = store.ports.cache.current()
      const current = (): boolean => reserved.get(key) === reservation && session === store.ports.cache.current()
      const release = () => reserved.get(key) === reservation && reserved.delete(key)
      const previous = reserved.get(key)
      if (previous) yield* previous.cancel
      const reservation = yield* Late.make({ owner, key, query, store, mine, current, release, take, onSettled })
      if (session !== store.ports.cache.current()) return yield* reservation.cancel
      reserved.set(key, reservation)
    },
    (effect) => Effect.ignore(effect),
  )
  const reservationOf = (key: DataKey, query: string) =>
    Option.filter(Option.fromUndefinedOr(reserved.get(key)), (reservation) => reservation.query === query)
  const isReserved = (key: DataKey, query: string) => Option.isSome(reservationOf(key, query))
  const arrive = (key: DataKey, received: Received) =>
    Effect.suspend(() =>
      Option.match(reservationOf(key, received.entry.query), {
        onNone: () => Effect.void,
        onSome: (reservation) => reservation.arrive(received),
      }),
    )
  // EOF wakes only keys still waiting for a frame. A decoder may still be running.
  const releaseReserved = Effect.suspend(() =>
    Effect.forEach(reserved.values(), (reservation) => reservation.close, { discard: true }),
  )
  const releaseExpired = (keys: ReadonlyArray<string>) =>
    Effect.map(
      Effect.forEach(reserved, ([key, reservation]) =>
        Effect.map(reservation.expire(keys), (hit) => Option.liftPredicate(key, () => hit)),
      ),
      Arr.getSomes,
    )
  const releaseUnused = Effect.suspend(() =>
    Effect.forEach(reserved.values(), (reservation) => reservation.releaseUnused, { discard: true }),
  )
  const hasReservations = () => reserved.size > 0
  const endReservations = Effect.suspend(() =>
    Effect.forEach(reserved.values(), (reservation) => reservation.cancel, { discard: true }),
  )
  const supersede = (key: DataKey, asked: AnyRouteQuery) =>
    Effect.suspend(() =>
      Option.match(reservationOf(key, asked.source.definition.name), {
        onNone: () => Effect.void,
        onSome: (reservation) => Effect.asVoid(reservation.expire([key])),
      }),
    )

  /** A pending private answer hides only the value it may revoke.
   * A newer local write remains visible even if the server is still reading. */
  const blocksPrevious = (key: DataKey, asked: AnyRouteQuery, raw: unknown) =>
    allowsNoStore(asked) &&
    Option.exists(reservationOf(key, asked.source.definition.name), (reservation) =>
      Option.exists(store.snapshot(key, raw), (stamp) => stamp.version === reservation.version),
    )

  const bindShipped = (
    key: DataKey,
    asked: AnyRouteQuery,
    routeId: RouteId,
    bound: () => boolean,
    fallback?: (waiting: (query: AnyRouteQuery) => boolean) => Effect.Effect<void>,
  ): Effect.Effect<Arrival> =>
    Option.match(
      Option.filter(reservationOf(key, asked.source.definition.name), () => readsOnServer(asked)),
      {
        onNone: () => Effect.succeed(missing),
        onSome: (reservation) =>
          Effect.map(reservation.bind(asked, bound, fallback), (result: LateDecision) =>
            Match.value(result).pipe(
              Match.tag("Failed", ({ error }): Arrival => ({
                _tag: "Failed",
                error: new LoadFailed({ routeId, error }),
              })),
              Match.orElse((arrival): Arrival => arrival),
            ),
          ),
      },
    )
  return {
    reserve,
    arrive,
    hasReservations,
    releaseUnused,
    isReserved,
    blocksPrevious,
    supersede,
    releaseReserved,
    releaseExpired,
    endReservations,
    bindShipped,
  }
}
