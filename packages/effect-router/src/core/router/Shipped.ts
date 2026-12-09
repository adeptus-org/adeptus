import { Array as Arr, Deferred, Effect, Match as Matching, MutableRef, Option, Schema } from "effect"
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

  // Decided ------------------------------------------------------------------

  // What was decided of each key a render shipped: the first to ask decides (put it,
  // record its failure, take its `no-store` value, or refuse it), and every other
  // level or resource that reads the key takes that decision. Asked again, a refused
  // entry would be judged against a version that already has the write it lost to.
  // A decision holds the value it decided, so it lasts only as long as someone may
  // still ask for it: the first screen's, until that screen's first decision ends
  // (its levels and resources all ask while it lasts); a late entry's, while it is
  // being decided (whoever waits for the same arrival meanwhile takes it; one who asks
  // after finds it in the store, at a version the reservation no longer has).
  const decisions = new Map<string, Deferred.Deferred<Option.Option<unknown>>>()
  const firstLasts = MutableRef.make(true)
  /** The key's decision for the render: taken by `decide` the first time, then shared
   * for as long as it may be asked for. */
  const decide = (key: string, decision: Effect.Effect<Option.Option<unknown>>) =>
    Effect.suspend(() =>
      Option.match(Option.fromUndefinedOr(decisions.get(key)), {
        onSome: Deferred.await,
        onNone: () => {
          const decided = Deferred.makeUnsafe<Option.Option<unknown>>()
          decisions.set(key, decided)
          return Effect.onExit(decision, (exit) =>
            Effect.andThen(
              Deferred.done(decided, exit),
              Effect.sync(() => {
                if (!MutableRef.get(firstLasts) && decisions.get(key) === decided) decisions.delete(key)
              }),
            ))
        },
      })
    )

  // Accepted -----------------------------------------------------------------

  /** A query's answer a server shipped, decoded with the query's schema and put in the
   * store as the network's answer, with the timing the server's answer had (an HTTP
   * max-age, say), counted from when the page received it. Only while the key is at
   * the version it had before the answer was decoded (or reserved): a write made
   * meanwhile is newer, and stays. The value when it was put; only then is what it
   * was built from told to the store. The one rule for every shipped answer, decided
   * once for the key. */
  const accept = (key: string, asked: AnyRouteQuery, received: Received, raw: unknown, reservedAt: Option.Option<string>) =>
    decide(
      key,
      Effect.gen(function*() {
        const version = yield* Option.match(reservedAt, { onNone: () => store.version(key), onSome: Effect.succeed })
        const value = yield* decoded(Schema.toCodecJson(asked.source.definition.success), raw)
        for (const one of Option.toArray(value)) {
          const put = yield* store.adopt(key, one, {
            lifetime: received.entry.lifetime,
            receivedAt: Option.getOrUndefined(received.receivedAt),
            schema: asked.source.definition.success,
            tags: queryTags(asked),
            ifVersion: version,
          })
          if (put) {
            yield* builtFromShipped(key, received.entry)
            return Option.some(one)
          }
        }
        return Option.none<unknown>()
      }),
    )

  // The first screen ---------------------------------------------------------

  // Its data as a server's render shipped it: answered by the network for this very
  // response, so that screen draws it as it is, without asking again (a `no-cache`
  // entry is stale at once). The next visit asks.
  const shippedForFirst = new Set<string>()
  // Its failure as a server's render shipped it: that screen draws it (its error view,
  // its retry) instead of loading again. A retry or the next visit loads.
  const failedForFirst = new Map<string, LoadErrorData>()
  // The `no-store` answers a server's render drew it with: each answers its key for
  // every level of the first decision that reads it, and goes when that decision ends
  // (however it ends). Never in the store: the next visit asks.
  const onceForFirst = new Map<string, { readonly value: unknown }>()
  /** A failure a server's render shipped for the first screen, decoded with the query's
   * `error` schema: that screen's failure only while the key is at the version it had
   * before it was decoded. A value written meanwhile is newer, and is drawn instead. */
  const acceptFailure = (key: string, asked: AnyRouteQuery, routeId: RouteId, raw: unknown) =>
    decide(
      key,
      Effect.gen(function*() {
        const version = yield* store.version(key)
        const error = yield* decoded(Schema.toCodecJson(asked.source.definition.error), raw)
        const current = (yield* store.version(key)) === version
        for (const failure of Option.toArray(Option.filter(error, () => current))) {
          failedForFirst.set(key, new LoadFailed({ routeId, error: failure }))
        }
        return Option.filter(error, () => current)
      }),
    )
  const first = {
    shipped: (key: string) => {
      shippedForFirst.add(key)
    },
    failed: (key: string, error: LoadErrorData) => {
      failedForFirst.set(key, error)
    },
    once: (key: string, value: unknown) => {
      onceForFirst.set(key, { value })
    },
    /** Whether the first screen's data under the key is the render's own answer. */
    wasShipped: (key: string) => shippedForFirst.has(key),
    failureOf: (key: string) => Option.fromUndefinedOr(failedForFirst.get(key)),
    onceOf: (key: string) => Option.fromUndefinedOr(onceForFirst.get(key)),
    /** The first decision ended, or its session did: the no-store answers go, and what
     * was decided of the render's keys with them. */
    end: () => {
      MutableRef.set(firstLasts, false)
      onceForFirst.clear()
      decisions.clear()
    },
  }

  // Late entries -------------------------------------------------------------

  /** Whoever would load the key waits for what the render is still sending instead. */
  const reserve = (key: string) =>
    Effect.gen(function*() {
      reserved.set(key, { arrived: yield* Deferred.make<Option.Option<Received>>(), version: yield* store.version(key) })
    })
  const isReserved = (key: string) => reserved.has(key)
  /** A late entry came for a reserved key: whoever waits for it takes it. */
  const arrive = (key: string, received: Received) =>
    Effect.suspend(() =>
      Option.match(Option.fromUndefinedOr(reserved.get(key)), {
        onNone: () => Effect.void,
        onSome: (reservation) => Effect.asVoid(Deferred.succeed(reservation.arrived, Option.some(received))),
      })
    )
  /** Lets go of what never came: whoever waits for it loads it as any other. */
  const releaseReserved = Effect.suspend(() =>
    Effect.forEach(reserved.values(), (reservation) => Deferred.succeed(reservation.arrived, Option.none()), { discard: true })
  )
  /** Another session: what the render was still sending was for the one before. */
  const endReservations = Effect.andThen(releaseReserved, Effect.sync(() => reserved.clear()))

  /** A reserved entry that came, taken as its query reads it. */
  const taken = (key: string, asked: AnyRouteQuery, routeId: RouteId, received: Received, version: string): Effect.Effect<Arrival> =>
    Matching.valueTags(received.entry.result, {
      Success: ({ value }) =>
        // Not put (it did not decode, or a write made since is newer): read as any other.
        Effect.map(accept(key, asked, received, value, Option.some(version)), (put): Arrival =>
          Option.match(put, { onSome: () => adopted, onNone: () => missing })),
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

  return { accept, acceptFailure, decide, first, reserve, isReserved, arrive, releaseReserved, endReservations, awaitShipped }
})

export type Shipped = Effect.Success<ReturnType<typeof make>>
