import { Array as Arr, Deferred, Effect, Match as Matching, Option, Schema } from "effect"
import type { Stream } from "effect"
import { LoadError, LoadFailed } from "../errors"
import type { RouteId } from "../Ids"
import type { AnyRouteQuery } from "../RouteQuery"
import type { InitialDatum, ReceivedLate, ShippedEntry } from "../ServerPayload"
import { Store } from "../Store"
import { decoded } from "./Entry"
import { queryTags } from "./Loads"
import type { LoadErrorData } from "./State"

// What a server's render shipped: the first screen's entries, and those it sent later.
//
// A server's render may send a resource's entry after the first screen, in the
// same response. Each is reserved: whoever would load it waits for it instead, and
// adopts it in the store as the network's answer (or its typed failure). When the
// response ends (or is cut), what never came is released, and loaded as any other.
// One written in the store since it was reserved (a change made meanwhile) is not
// adopted: it is older than what the store has.

/** What a resource a server's render was still sending came as: it never came (or
 * was never reserved), so it is loaded as any other; it was adopted in the store, so
 * it is read there and nothing loads behind it; or its failure, as the query types it. */
export const Arrival = Schema.Union([
  Schema.TaggedStruct("Missing", {}),
  Schema.TaggedStruct("Adopted", {}),
  Schema.TaggedStruct("Failed", { error: LoadError }),
]).pipe(Schema.toTaggedUnion("_tag"))
export type Arrival = typeof Arrival.Type
export const missing: Arrival = { _tag: "Missing" }
export const adopted: Arrival = { _tag: "Adopted" }

/** A shipped entry, and when the page received it: what its lifetime counts from. */
export interface Received {
  readonly entry: ShippedEntry
  readonly receivedAt: Option.Option<number>
}


/** What a server's render shipped for the page (`ServerPayload`), as the router is given it. */
export interface Hydrate {
  readonly identity: string
  readonly entries: ReadonlyArray<ShippedEntry>
  /** When the page received them, by the clock the router runs on: their lifetimes
   * count from then, not from when the router starts. From the start without it. */
  readonly receivedAt?: number
  /** The render they came from: a late entry of another is never adopted. */
  readonly render?: string
  /** Entries the server is still loading, sent later in `late`: the screen waits for
   * them instead of asking for them, until `late` ends. */
  readonly pending?: ReadonlyArray<{ readonly key: string; readonly query: string }>
  /** Each with when it arrived, if the page said: from when the router took it otherwise. */
  readonly late?: Stream.Stream<ReceivedLate>
  /** The `no-store` answers the server drew the first screen with
   * (`ServerPayload.initialData`): each answers its key for the first decision only,
   * for every level that reads it, and is never kept (not in the store, its storage
   * or the history entry). One that does not decode is loaded as any other. */
  readonly initialData?: ReadonlyArray<InitialDatum>
}

/** What a server's render shipped, as this router takes it: the entries reserved until
 * they come, and the first screen's answers, failures and `no-store` values. */
export const make = Effect.fnUntraced(function*() {
  const store = yield* Store
  const reserved = new Map<string, { readonly arrived: Deferred.Deferred<Option.Option<Received>>; readonly version: string }>()
  /** Lets go of what never came: whoever waits for it loads it as any other. */
  const releaseReserved = Effect.suspend(() =>
    Effect.forEach(reserved.values(), (reservation) => Deferred.succeed(reservation.arrived, Option.none()), { discard: true })
  )
  /** What a shipped entry was built from, told to this store at the versions it has
   * of them now: a later change to one of them here makes it old. */
  const builtFromShipped = (key: string, entry: ShippedEntry) =>
    Arr.match(entry.builtFrom ?? [], {
      onEmpty: () => Effect.void,
      onNonEmpty: (builtFrom) =>
        Effect.flatMap(
          Effect.forEach(builtFrom, (dep) => Effect.map(store.version(dep), (version) => [dep, version] as const)),
          (reads) => store.dependOn(key, new Map(reads)),
        ),
    })
  /** Puts a query's entry a server shipped in the store, as the network's answer,
   * with the timing the server's answer had (an HTTP max-age, say), not the query's
   * default, counted from when the page received it. Only if the key is still at the
   * version it had before the answer was decoded: a write made meanwhile is newer.
   * True when it was put; only then is what it was built from told to the store. */
  const adopt = (key: string, asked: AnyRouteQuery, { entry, receivedAt }: Received, value: unknown, ifVersion: string) =>
    Effect.tap(
      store.adopt(key, value, {
        lifetime: entry.lifetime,
        receivedAt: Option.getOrUndefined(receivedAt),
        schema: asked.source.definition.success,
        tags: queryTags(asked),
        ifVersion,
      }),
      (put) => Effect.when(builtFromShipped(key, entry), Effect.succeed(put)),
    )
  // The first screen's data as a server's render shipped it: answered by the
  // network for this very response, so that screen draws it as it is, without
  // asking again (a `no-cache` entry is stale at once). The next visit asks.
  const shippedForFirst = new Set<string>()
  // The first screen's failure as a server's render shipped it: that screen draws it
  // (its error view, its retry) instead of loading again. A retry or the next visit loads.
  const failedForFirst = new Map<string, LoadErrorData>()
  // The `no-store` answers a server's render drew the first screen with: each answers
  // its key for every level of the first decision that reads it, and goes when that
  // decision ends (however it ends). Never in the store: the next visit asks.
  const onceForFirst = new Map<string, { readonly value: unknown }>()

  /** A reserved entry that came, taken as its query reads it. */
  const taken = (key: string, asked: AnyRouteQuery, routeId: RouteId, received: Received, version: string): Effect.Effect<Arrival> =>
    Matching.valueTags(received.entry.result, {
      Success: ({ value }) =>
        Effect.flatMap(decoded(Schema.toCodecJson(asked.source.definition.success), value), Option.match({
          onNone: (): Effect.Effect<Arrival> => Effect.succeed(missing),
          onSome: (value): Effect.Effect<Arrival> => Effect.as(adopt(key, asked, received, value, version), adopted),
        })),
      Failure: ({ error }) =>
        Effect.map(decoded(Schema.toCodecJson(asked.source.definition.error), error), Option.match({
          onNone: (): Arrival => missing,
          onSome: (error): Arrival => ({ _tag: "Failed", error: new LoadFailed({ routeId, error }) }),
        })),
      Defect: () => Effect.succeed(missing),
    })

  /** What a resource came as, if a server's render was still sending it. */
  const awaitShipped = Effect.fn("Router.awaitShipped")(function*(key: string, asked: AnyRouteQuery, routeId: RouteId): Effect.fn.Return<Arrival> {
    return yield* Option.match(Option.fromUndefinedOr(reserved.get(key)), {
      onNone: () => Effect.succeed(missing),
      onSome: (reservation) =>
        Effect.gen(function*() {
          const received = yield* Deferred.await(reservation.arrived)
          reserved.delete(key)
          const current = Option.isSome(received) && (yield* store.version(key)) === reservation.version
          return yield* Option.match(Option.filter(received, () => current), {
            onNone: () => Effect.succeed(missing),
            onSome: (received) => taken(key, asked, routeId, received, reservation.version),
          })
        }),
    })
  })

  return { reserved, releaseReserved, adopt, shippedForFirst, failedForFirst, onceForFirst, awaitShipped }
})

export type Shipped = Effect.Success<ReturnType<typeof make>>
