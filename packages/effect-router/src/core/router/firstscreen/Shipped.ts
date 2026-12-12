import { Boolean as Bool, Clock, Context, Deferred, Effect, Layer, Match as Matching, Option, Schema } from "effect"
import type { Stream } from "effect"
import { LoadDefect, LoadFailed } from "../../errors"
import type { RouteId } from "../../Ids"
import { JournalWriter } from "../../journal/Writer"
import type { Metadata } from "../../query/Query"
import { sameQueryContract, sameQueryData } from "../../query/RouteQuery"
import type { AnyRouteQuery } from "../../query/RouteQuery"
import type { InitialDatum, ReceivedLate, ShippedEntry } from "../../ServerPayload"
import { fromPorts, remainingAt, spent, type Lifetime } from "../../store/Store"
import { claimSnapshot, decoded } from "../history/Entry"
import { queryTags, type DataContract } from "../reads/Queries"
import type { LoadErrorData } from "../screen/State"
import * as Reservations from "./ShippedReservations"
import type { LateDecision, Received } from "./ShippedReservations"
export { Arrival } from "./ShippedReservations"

// What a server's render shipped: the first screen's entries, and those it sent later.
//
// A server's render may send a resource's entry after the first screen, in the
// same response. Each is reserved: whoever would load it waits for it instead, and
// adopts it in the store as the network's answer (or its typed failure). When the
// response ends (or is cut), what never came is released, and loaded as any other.
// One written in the store since it was reserved (a change made meanwhile) is not
// adopted: it is older than what the store has.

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
  const store = yield* fromPorts
  const clock = yield* Clock.Clock
  const journal = yield* Effect.serviceOption(JournalWriter)
  // Decided ------------------------------------------------------------------

  // What was decided of each key a render shipped: the first to ask decides (put it,
  // record its failure, take its `no-store` value, or refuse it), and every other
  // level or resource that reads the key takes that decision. Asked again, a refused
  // entry would be judged against a version that already has the write it lost to.
  // Only the initial payload uses this table. Each late reservation owns its own decision.
  type Kind = "held" | "once" | "failure"
  const decisions = new Map<string, { readonly query: Metadata; readonly kind: Kind; readonly result: Deferred.Deferred<Option.Option<unknown>> }>()
  const decide = (key: string, asked: DataContract, kind: Kind, decision: Effect.Effect<Option.Option<unknown>>) =>
    Effect.suspend(() => {
      const query = asked.source.definition
      const matches = Matching.value(kind).pipe(Matching.when("failure", () => sameQueryContract), Matching.orElse(() => sameQueryData))
      return Option.match(Option.fromUndefinedOr(decisions.get(key)), {
        // Taken already: the same decision, for a reader of the same kind and contract.
        onSome: (existing) => Bool.match(existing.kind === kind && matches(existing.query, query), {
          onTrue: () => Deferred.await(existing.result),
          onFalse: () => Effect.succeedNone,
        }),
        onNone: () => {
          const result = Deferred.makeUnsafe<Option.Option<unknown>>()
          decisions.set(key, { query, kind, result })
          return Effect.onExit(decision, (exit) => Deferred.done(result, exit))
        },
      })
    })

  // Accepted -----------------------------------------------------------------

  /** A query's answer a server shipped, decoded with the query's schema and put in the
   * store as the network's answer, with the timing the server's answer had (an HTTP
   * max-age, say), counted from when the page received it. Only while the key is at
   * the version it had before the answer was decoded (or reserved): a write made
   * meanwhile is newer, and stays. The value when it was put; only then is what it
   * was built from told to the store. */
  const acceptAt = Effect.fnUntraced(function*(key: string, asked: DataContract, received: Received, raw: unknown, version: string, current = () => true) {
    const now = clock.currentTimeMillisUnsafe()
    const at = Math.min(now, Option.getOrElse(received.receivedAt, () => now))
    const usable = () => current() && remainingAt(received.entry.lifetime, at, clock.currentTimeMillisUnsafe()).usableFor !== 0
    type Taken = { readonly value: unknown; readonly kept: boolean; readonly at: number }
    /** Still at the version it had, and its answer still usable. */
    const unchanged = Effect.map(store.version(key), (now) => usable() && now === version)
    const decodeStart = clock.currentTimeMillisUnsafe()
    const one = yield* decoded(Schema.toCodecJson(asked.source.definition.success), raw)
    const decodeMillis = Math.max(0, clock.currentTimeMillisUnsafe() - decodeStart)
    yield* Option.match(journal, {
      onNone: () => Effect.void,
      onSome: (writer) => writer.write({ _tag: "RenderPhaseRecorded", phase: "decode", label: key, millis: decodeMillis }),
    })
    if (Option.isNone(one)) return Option.none<Taken>()
    if (!(yield* unchanged)) return Option.none<Taken>()
    if (!(yield* claimSnapshot(store, key, asked.source.definition.success)) || !usable()) return Option.none<Taken>()
    const put = yield* store.adopt(key, one.value, {
      lifetime: received.entry.lifetime,
      receivedAt: at,
      // claimSnapshot already validated the memory contract. Passing a schema
      // to adopt also enables durable storage, which only queries opt into.
      ...("loaderTags" in asked ? {} : { schema: asked.source.definition.success }),
      tags: queryTags(asked, one.value),
      ifVersion: version,
      builtFrom: received.entry.builtFrom,
    })
    // Not taken, and nothing written since: the cache keeps nothing. The value is
    // still the render's answer, as it came.
    // Its lifetime counts from when the page received it.
    const taken = put ? usable() : yield* unchanged
    return Option.some<Taken>({ value: one.value, kept: put, at }).pipe(Option.filter(() => taken))
  })
  /** An entry of the first screen: put in the cache, or, by a cache that keeps nothing,
   * taken as the render's one answer for the first decision, as its `no-store` data is. */
  const accept = (key: string, asked: DataContract, received: Received, raw: unknown) =>
    decide(key, asked, "held", Effect.flatMap(store.version(key), (version) =>
      Effect.map(acceptAt(key, asked, received, raw, version), Option.map((taken) => {
        Bool.match(taken.kept, {
          onTrue: () => first.shipped(key, asked, taken.value, received.entry, taken.at),
          onFalse: () => first.once(key, asked, taken.value, true, received.entry, taken.at),
        })
        return taken.value
      }))))

  // The first screen ---------------------------------------------------------

  type TimedAnswer = { readonly value: unknown; readonly lifetime: Lifetime; readonly at: number; readonly staleOnArrival: boolean }
  type FirstAnswer =
    | TimedAnswer & { readonly _tag: "Held"; readonly version: string }
    | TimedAnswer & { readonly _tag: "Once"; readonly storable: boolean }
    | { readonly _tag: "Failure"; readonly forRoute: (routeId: RouteId) => LoadErrorData }
  const answers = new Map<string, { readonly query: Metadata; readonly answer: FirstAnswer }>()
  /** The first screen's answer of `key`, for a reader of its data (of its error
   * contract, for a failure). */
  const answerFor = (key: string, asked: DataContract): Option.Option<FirstAnswer> =>
    Option.map(Option.filter(Option.fromUndefinedOr(answers.get(key)), (entry) =>
      Matching.value(entry.answer).pipe(
        Matching.tag("Failure", () => sameQueryContract),
        Matching.orElse(() => sameQueryData),
      )(entry.query, asked.source.definition)), (entry) => entry.answer)
  const acceptFailure = (key: string, asked: DataContract, raw: unknown) =>
    decide(key, asked, "failure", Effect.gen(function*() {
      const version = yield* store.version(key)
      const decodedError = yield* decoded(Schema.toCodecJson(asked.source.definition.error), raw)
      const unchanged = (yield* store.version(key)) === version
      const error = Option.filter(decodedError, () => unchanged)
      for (const value of Option.toArray(error)) {
        answers.set(key, { query: asked.source.definition, answer: {
          _tag: "Failure", forRoute: (routeId) => new LoadFailed({ routeId, error: value }),
        } })
      }
      return error
    }))
  const current = (key: string, answer: Extract<FirstAnswer, { _tag: "Held" }>) =>
    Option.exists(store.snapshot(key, answer.value), (stamp) => stamp.version === answer.version)
  const first = {
    shipped: (key: string, asked: DataContract, value: unknown, entry: ShippedEntry, at: number) => {
      for (const stamp of Option.toArray(Option.filter(store.snapshot(key, value), () => !answers.has(key)))) {
        answers.set(key, { query: asked.source.definition, answer: {
          _tag: "Held", value, version: stamp.version, lifetime: entry.lifetime, at, staleOnArrival: Reservations.staleByDesign(entry),
        } })
      }
    },
    defect: (key: string, asked: DataContract) => {
      // The first answer stays: a defect told after it changes nothing.
      answers.set(key, answers.get(key) ?? { query: asked.source.definition, answer: { _tag: "Failure", forRoute: LoadDefect.fromServer } })
    },
    once: (key: string, asked: DataContract, value: unknown, storable: boolean, timing: Pick<InitialDatum, "lifetime" | "becameStale">, at: number) => {
      answers.set(key, { query: asked.source.definition, answer: {
        _tag: "Once", value, storable, lifetime: timing.lifetime ?? spent, at, staleOnArrival: Reservations.staleByDesign(timing),
      } })
    },
    /** The render's own answer, while its committed version still supplies the read. */
    wasShipped: (key: string, asked: DataContract) => {
      return Option.exists(answerFor(key, asked), (answer) => answer._tag === "Held" && current(key, answer))
    },
    /** Judge the current render's answer by the same clock that received it.
     * An answer stale by design also serves this first decision once. */
    answersFirstRead: (key: string, asked: DataContract, value: unknown) =>
      Option.exists(answerFor(key, asked), (answer) => answer._tag !== "Failure" &&
        Object.is(value, answer.value) &&
        (answer.staleOnArrival || remainingAt(answer.lifetime, answer.at, clock.currentTimeMillisUnsafe()).freshFor > 0) &&
        (answer._tag === "Once" ? answer.storable : current(key, answer))),
    failureOf: (key: string, asked: DataContract, routeId: RouteId): Option.Option<LoadErrorData> => {
      return Option.flatMap(answerFor(key, asked), (answer) => Matching.value(answer).pipe(
        Matching.tag("Failure", ({ forRoute }) => Option.some(forRoute(routeId))),
        Matching.orElse(() => Option.none()),
      ))
    },
    onceOf: (key: string, asked: DataContract) => {
      return Option.filter(
        Option.flatMap(answerFor(key, asked), (answer) => Matching.value(answer).pipe(
          Matching.tag("Once", (once) => Option.some(once)),
          Matching.orElse(() => Option.none()),
        )),
        // One the cache could keep goes by its lifetime: used up, it is no answer.
        (once) => !once.storable || remainingAt(once.lifetime, once.at, clock.currentTimeMillisUnsafe()).usableFor !== 0,
      )
    },
    end: () => {
      answers.clear()
      decisions.clear()
    },
  }

  // Late entries -------------------------------------------------------------

  const taken = (key: string, asked: AnyRouteQuery, received: Received, version: string, current: () => boolean): Effect.Effect<LateDecision> =>
    Matching.valueTags(received.entry.result, {
      Success: ({ value }) =>
        Effect.map(acceptAt(key, asked, received, value, version, current), Option.match({
          onNone: () => Reservations.missing,
          onSome: (taken): LateDecision => Bool.match(taken.kept, {
            onTrue: () => ({ _tag: "Adopted", ...Reservations.firstRead(received.entry) }),
            onFalse: () => ({ _tag: "Delivered", value: taken.value, lifetime: received.entry.lifetime, at: taken.at, ...Reservations.firstRead(received.entry) }),
          }),
        })),
      Failure: ({ error }) =>
        Effect.gen(function*(): Effect.fn.Return<LateDecision> {
          const failure = yield* decoded(Schema.toCodecJson(asked.source.definition.error), error)
          return Option.isSome(failure) && current() && (yield* store.version(key)) === version
            ? { _tag: "Failed", error: failure.value }
            : Reservations.missing
        }),
      Defect: () => Effect.succeed(Reservations.missing),
    })

  return {
    accept, acceptFailure, decide, first,
    ...Reservations.make(store, taken, (info) =>
      Option.match(journal, {
        onNone: () => Effect.void,
        onSome: (writer) => writer.write({ _tag: "LateEntrySettled", ...info }),
      })),
  }
})

export type Shipped = Effect.Success<ReturnType<typeof make>>

/** What a server's render shipped, as the engine asks it. */
export class ShippedAnswers extends Context.Service<ShippedAnswers, Shipped>()("effect-router/router/ShippedAnswers") {}

export const layer = Layer.effect(ShippedAnswers, make())
