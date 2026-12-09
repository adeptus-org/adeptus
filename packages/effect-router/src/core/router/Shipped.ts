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

/** A late failure belongs to the route asking for it. Only the decoded query error is shared. */
type LateDecision = Exclude<Arrival, { readonly _tag: "Failed" }> | { readonly _tag: "Failed"; readonly error: unknown }

interface Reservation {
  readonly arrived: Deferred.Deferred<Option.Option<Received>>
  readonly read: (asked: AnyRouteQuery) => Effect.Effect<LateDecision>
}

/** What a server's render shipped, as this router takes it: the entries reserved until
 * they come, and the first screen's answers, failures and `no-store` values. */
export const make = Effect.fnUntraced(function*() {
  const store = yield* Store
  const reserved = new Map<string, Reservation>()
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
  // Only the initial payload uses this table. Each late reservation owns its own decision.
  const decisions = new Map<string, Deferred.Deferred<Option.Option<unknown>>>()
  const decide = (key: string, decision: Effect.Effect<Option.Option<unknown>>) =>
    Effect.suspend(() =>
      Option.match(Option.fromUndefinedOr(decisions.get(key)), {
        onSome: Deferred.await,
        onNone: () => {
          const decided = Deferred.makeUnsafe<Option.Option<unknown>>()
          decisions.set(key, decided)
          return Effect.onExit(decision, (exit) => Deferred.done(decided, exit))
        },
      })
    )

  // Accepted -----------------------------------------------------------------

  /** A query's answer a server shipped, decoded with the query's schema and put in the
   * store as the network's answer, with the timing the server's answer had (an HTTP
   * max-age, say), counted from when the page received it. Only while the key is at
   * the version it had before the answer was decoded (or reserved): a write made
   * meanwhile is newer, and stays. The value when it was put; only then is what it
   * was built from told to the store. */
  const acceptAt = Effect.fnUntraced(function*(key: string, asked: AnyRouteQuery, received: Received, raw: unknown, version: string) {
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
  })
  const accept = (key: string, asked: AnyRouteQuery, received: Received, raw: unknown) =>
    decide(key, Effect.flatMap(store.version(key), (version) => acceptAt(key, asked, received, raw, version)))

  // The first screen ---------------------------------------------------------

  // Its data as a server's render shipped it: answered by the network for this very
  // response, so that screen draws it as it is, without asking again (a `no-cache`
  // entry is stale at once). The next visit asks.
  const shippedForFirst = new Map<string, { readonly value: unknown; readonly version: string }>()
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
    shipped: (key: string, value: unknown) => {
      if (shippedForFirst.has(key)) return
      for (const stamp of Option.toArray(store.snapshot(key, value))) {
        shippedForFirst.set(key, { value, version: stamp.version })
      }
    },
    failed: (key: string, error: LoadErrorData) => {
      failedForFirst.set(key, error)
    },
    once: (key: string, value: unknown) => {
      onceForFirst.set(key, { value })
    },
    /** The render's own answer, while its committed version still supplies the read. */
    wasShipped: (key: string) => {
      const accepted = shippedForFirst.get(key)
      return accepted !== undefined && Option.exists(store.snapshot(key, accepted.value), (stamp) => stamp.version === accepted.version)
    },
    failureOf: (key: string) => Option.fromUndefinedOr(failedForFirst.get(key)),
    onceOf: (key: string) => Option.fromUndefinedOr(onceForFirst.get(key)),
    /** The first decision ended, or its session did: the no-store answers go, and what
     * was decided of the render's keys with them. */
    end: () => {
      shippedForFirst.clear()
      onceForFirst.clear()
      decisions.clear()
    },
  }

  // Late entries -------------------------------------------------------------

  const taken = (key: string, asked: AnyRouteQuery, received: Received, version: string): Effect.Effect<LateDecision> =>
    Matching.valueTags(received.entry.result, {
      Success: ({ value }) =>
        Effect.map(acceptAt(key, asked, received, value, version), (put) => Option.isSome(put) ? adopted : missing),
      Failure: ({ error }) =>
        Effect.gen(function*(): Effect.fn.Return<LateDecision> {
          const failure = yield* decoded(Schema.toCodecJson(asked.source.definition.error), error)
          return Option.isSome(failure) && (yield* store.version(key)) === version
            ? { _tag: "Failed", error: failure.value }
            : missing
        }),
      Defect: () => Effect.succeed(missing),
    })

  /** The reservation shares its decision through decoding and adoption, even across the
   * first commit. Interrupting one reader leaves the work running for its other readers. */
  const reserve = Effect.fnUntraced(function*(key: string) {
    const version = yield* store.version(key)
    const arrived = yield* Deferred.make<Option.Option<Received>>()
    const requested = yield* Deferred.make<Effect.Effect<LateDecision>>()
    let active: object
    const decision = yield* Effect.cached(Effect.suspend(() => {
      const run = {}
      active = run
      return Effect.flatten(Deferred.await(requested)).pipe(Effect.ensuring(Effect.sync(() => {
        // A replacement can start while an abandoned decoder runs its finalizers.
        if (active === run && reserved.get(key) === reservation) reserved.delete(key)
      })))
    }))
    const reservation: Reservation = {
      arrived,
      read: Effect.fnUntraced(function*(asked) {
        // Until an entry arrives there is no adoption to cancel: a later screen can still await it.
        const received = yield* Deferred.await(arrived)
        if (Option.isNone(received)) return missing
        yield* Deferred.succeed(requested, Effect.flatMap(store.version(key), (current) =>
          current === version ? taken(key, asked, received.value, version) : Effect.succeed(missing)))
        return yield* decision
      }),
    }
    reserved.set(key, reservation)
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
    Effect.forEach(reserved, ([key, reservation]) => Effect.map(Deferred.succeed(reservation.arrived, Option.none()), (released) => {
      if (released && reserved.get(key) === reservation) reserved.delete(key)
    }), { discard: true })
  )
  /** Another session: what the render was still sending was for the one before. */
  const endReservations = Effect.andThen(releaseReserved, Effect.sync(() => reserved.clear()))

  /** What a resource came as, if a server's render was still sending it. */
  const awaitShipped = Effect.fn("Router.awaitShipped")(function*(key: string, asked: AnyRouteQuery, routeId: RouteId): Effect.fn.Return<Arrival> {
    const reservation = reserved.get(key)
    if (!reservation) return missing
    const decision = yield* reservation.read(asked)
    return decision._tag === "Failed"
      ? { _tag: "Failed", error: new LoadFailed({ routeId, error: decision.error }) }
      : decision
  })

  return { accept, acceptFailure, decide, first, reserve, isReserved, arrive, releaseReserved, endReservations, awaitShipped }
})

export type Shipped = Effect.Success<ReturnType<typeof make>>
