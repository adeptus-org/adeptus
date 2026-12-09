import { Boolean as Bool, Clock, Deferred, Effect, Match as Matching, Option, Schema } from "effect"
import type { Stream } from "effect"
import { LoadDefect, LoadError, LoadFailed } from "../errors"
import type { RouteId } from "../Ids"
import type { Metadata } from "../Query"
import { sameQueryContract, sameQueryData } from "../RouteQuery"
import type { AnyRouteQuery } from "../RouteQuery"
import type { InitialDatum, ReceivedLate, ShippedEntry } from "../ServerPayload"
import { fromPorts, Lifetime } from "../Store"
import { claimSnapshot, decoded } from "./Entry"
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
 * it is read there and nothing loads behind it; it came, and a cache that keeps
 * nothing did not take it, so it is drawn as it came (`Delivered`), with the time its
 * response allowed; or its failure, as the query types it. */
export const Arrival = Schema.Union([
  Schema.TaggedStruct("Missing", {}),
  Schema.TaggedStruct("Adopted", {}),
  Schema.TaggedStruct("Delivered", { value: Schema.Unknown, lifetime: Lifetime, at: Schema.Number }),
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
  readonly query: string
  readonly arrived: Deferred.Deferred<Option.Option<Received>>
  readonly read: (asked: AnyRouteQuery) => Effect.Effect<LateDecision>
}

/** What a server's render shipped, as this router takes it: the entries reserved until
 * they come, and the first screen's answers, failures and `no-store` values. */
export const make = Effect.fnUntraced(function*() {
  const store = yield* fromPorts
  const clock = yield* Clock.Clock
  const reserved = new Map<string, Reservation>()
  /** Reserved keys made old (an action saved over them) are no longer the render's to
   * answer: what it was still sending is older. Their readers load them as any other. */
  const releaseExpired = (keys: ReadonlyArray<string>) =>
    Effect.forEach(keys, (key) =>
      Option.match(Option.fromUndefinedOr(reserved.get(key)), {
        onNone: () => Effect.void,
        onSome: (reservation) =>
          Effect.map(Deferred.succeed(reservation.arrived, Option.none()), (released) => {
            if (released && reserved.get(key) === reservation) reserved.delete(key)
          }),
      }), { discard: true })
  // Decided ------------------------------------------------------------------

  // What was decided of each key a render shipped: the first to ask decides (put it,
  // record its failure, take its `no-store` value, or refuse it), and every other
  // level or resource that reads the key takes that decision. Asked again, a refused
  // entry would be judged against a version that already has the write it lost to.
  // Only the initial payload uses this table. Each late reservation owns its own decision.
  type Kind = "held" | "once" | "failure"
  const decisions = new Map<string, { readonly query: Metadata; readonly kind: Kind; readonly result: Deferred.Deferred<Option.Option<unknown>> }>()
  const decide = (key: string, asked: AnyRouteQuery, kind: Kind, decision: Effect.Effect<Option.Option<unknown>>) =>
    Effect.suspend(() => {
      const query = asked.source.definition
      const existing = decisions.get(key)
      if (existing) {
        const matches = kind === "failure" ? sameQueryContract : sameQueryData
        return existing.kind === kind && matches(existing.query, query) ? Deferred.await(existing.result) : Effect.succeedNone
      }
      const result = Deferred.makeUnsafe<Option.Option<unknown>>()
      decisions.set(key, { query, kind, result })
      return Effect.onExit(decision, (exit) => Deferred.done(result, exit))
    })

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
      if ((yield* store.version(key)) !== version || !(yield* claimSnapshot(store, key, asked.source.definition.success))) return Option.none()
      const put = yield* store.adopt(key, one, {
        lifetime: received.entry.lifetime,
        receivedAt: Option.getOrUndefined(received.receivedAt),
        schema: asked.source.definition.success,
        tags: queryTags(asked),
        ifVersion: version,
        builtFrom: received.entry.builtFrom,
      })
      // Not taken, and nothing written since: the cache keeps nothing. The value is
      // still the render's answer, as it came.
      // Its lifetime counts from when the page received it.
      const at = Option.getOrElse(received.receivedAt, () => clock.currentTimeMillisUnsafe())
      if (put || (yield* store.version(key)) === version) return Option.some({ value: one, kept: put, at })
    }
    return Option.none<{ readonly value: unknown; readonly kept: boolean; readonly at: number }>()
  })
  /** An entry of the first screen: put in the cache, or, by a cache that keeps nothing,
   * taken as the render's one answer for the first decision, as its `no-store` data is. */
  const accept = (key: string, asked: AnyRouteQuery, received: Received, raw: unknown) =>
    decide(key, asked, "held", Effect.flatMap(store.version(key), (version) =>
      Effect.map(acceptAt(key, asked, received, raw, version), Option.map((taken) => {
        if (!taken.kept) first.once(key, asked, taken.value, true, received.entry.lifetime, taken.at)
        return taken.value
      }))))

  // The first screen ---------------------------------------------------------

  type FirstAnswer =
    | { readonly _tag: "Held"; readonly value: unknown; readonly version: string }
    | { readonly _tag: "Once"; readonly value: unknown; readonly storable: boolean; readonly lifetime: Lifetime; readonly at: number }
    | { readonly _tag: "Failure"; readonly forRoute: (routeId: RouteId) => LoadErrorData }
  const answers = new Map<string, { readonly query: Metadata; readonly answer: FirstAnswer }>()
  const answerFor = (key: string, asked: AnyRouteQuery) => {
    const entry = answers.get(key)
    if (!entry) return undefined
    const matches = entry.answer._tag === "Failure" ? sameQueryContract : sameQueryData
    return matches(entry.query, asked.source.definition) ? entry.answer : undefined
  }
  const acceptFailure = (key: string, asked: AnyRouteQuery, raw: unknown) =>
    decide(key, asked, "failure", Effect.gen(function*() {
      const version = yield* store.version(key)
      const error = yield* decoded(Schema.toCodecJson(asked.source.definition.error), raw)
      if (Option.isNone(error) || (yield* store.version(key)) !== version) return Option.none()
      answers.set(key, { query: asked.source.definition, answer: {
        _tag: "Failure", forRoute: (routeId) => new LoadFailed({ routeId, error: error.value }),
      } })
      return error
    }))
  const first = {
    shipped: (key: string, asked: AnyRouteQuery, value: unknown) => {
      if (answers.has(key)) return
      for (const stamp of Option.toArray(store.snapshot(key, value))) {
        answers.set(key, { query: asked.source.definition, answer: { _tag: "Held", value, version: stamp.version } })
      }
    },
    defect: (key: string, asked: AnyRouteQuery) => {
      if (!answers.has(key)) answers.set(key, { query: asked.source.definition, answer: { _tag: "Failure", forRoute: LoadDefect.fromServer } })
    },
    once: (key: string, asked: AnyRouteQuery, value: unknown, storable: boolean, lifetime: Lifetime, at: number) => {
      answers.set(key, { query: asked.source.definition, answer: { _tag: "Once", value, storable, lifetime, at } })
    },
    /** The render's own answer, while its committed version still supplies the read. */
    wasShipped: (key: string, asked: AnyRouteQuery) => {
      const answer = answerFor(key, asked)
      return answer?._tag === "Held" && Option.exists(store.snapshot(key, answer.value), (stamp) => stamp.version === answer.version)
    },
    failureOf: (key: string, asked: AnyRouteQuery, routeId: RouteId): Option.Option<LoadErrorData> => {
      const answer = answerFor(key, asked)
      return answer?._tag === "Failure" ? Option.some(answer.forRoute(routeId)) : Option.none()
    },
    onceOf: (key: string, asked: AnyRouteQuery) => {
      const answer = answerFor(key, asked)
      return answer?._tag === "Once" ? Option.some(answer) : Option.none()
    },
    end: () => {
      answers.clear()
      decisions.clear()
    },
  }

  // Late entries -------------------------------------------------------------

  const taken = (key: string, asked: AnyRouteQuery, received: Received, version: string): Effect.Effect<LateDecision> =>
    Matching.valueTags(received.entry.result, {
      Success: ({ value }) =>
        Effect.map(acceptAt(key, asked, received, value, version), Option.match({
          onNone: () => missing,
          onSome: (taken): LateDecision => Bool.match(taken.kept, {
            onTrue: () => adopted,
            onFalse: () => ({ _tag: "Delivered", value: taken.value, lifetime: received.entry.lifetime, at: taken.at }),
          }),
        })),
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
  const reserve = Effect.fnUntraced(function*(key: string, query: string) {
    const version = yield* store.version(key)
    const arrived = yield* Deferred.make<Option.Option<Received>>()
    const requested = yield* Deferred.make<Effect.Effect<LateDecision>>()
    let decidedBy: Metadata | undefined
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
      query,
      arrived,
      read: Effect.fnUntraced(function*(asked) {
        // Until an entry arrives there is no adoption to cancel: a later screen can still await it.
        const received = yield* Deferred.await(arrived)
        if (Option.isNone(received)) return missing
        const reader = asked.source.definition
        const matches = received.value.entry.result._tag === "Failure" ? sameQueryContract : sameQueryData
        if (decidedBy && !matches(reader, decidedBy)) return missing
        decidedBy = reader
        yield* Deferred.succeed(requested, Effect.flatMap(store.version(key), (current) =>
          current === version ? taken(key, asked, received.value, version) : Effect.succeed(missing)))
        return yield* decision
      }),
    }
    reserved.set(key, reservation)
  })
  const isReserved = (key: string, query: string) => reserved.get(key)?.query === query
  /** A late entry came for a reserved key: whoever waits for it takes it. */
  const arrive = (key: string, received: Received) =>
    Effect.suspend(() =>
      Option.match(Option.fromUndefinedOr(reserved.get(key)), {
        onNone: () => Effect.void,
        onSome: (reservation) => reservation.query === received.entry.query
          ? Effect.asVoid(Deferred.succeed(reservation.arrived, Option.some(received)))
          : Effect.void,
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
    if (reservation?.query !== asked.source.definition.name) return missing
    const decision = yield* reservation.read(asked)
    return decision._tag === "Failed"
      ? { _tag: "Failed", error: new LoadFailed({ routeId, error: decision.error }) }
      : decision
  })

  return { accept, acceptFailure, decide, first, reserve, isReserved, arrive, releaseReserved, releaseExpired, endReservations, awaitShipped }
})

export type Shipped = Effect.Success<ReturnType<typeof make>>
