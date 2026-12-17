import { Boolean as Bool, Clock, Deferred, Effect, Match as Matching, Option } from "effect"
import { LoadDefect, LoadFailed } from "../../errors"
import type { CacheStorageError } from "../../cache/CacheStorage"
import type { Scope } from "effect"
import type { RouteId } from "../../Ids"
import { sameResult, sameData, type ReadContract } from "../../ResultContract"
import type { InitialDatum, ShippedEntry } from "../../ServerPayload"
import { remainingAt, spent, type Lifetime, type StoreShape } from "../../store/Store"
import { queryTags, type DataContract } from "../reads/Queries"
import type { LoadErrorData } from "../screen/State"
import type { Adoption } from "./Adoption"
import { staleByDesign, type Received } from "./Arrival"

/** A `no-store` answer the render drew the first screen with, as the first decision
 * takes it: its value, how long it was good for, and whether the cache could keep it. */
export interface OnceAnswer {
  readonly _tag: "Once"
  readonly value: unknown
  readonly lifetime: Lifetime
  readonly at: number
  readonly staleOnArrival: boolean
  readonly storable: boolean
}

/** What the render answered the first screen with, as its first decision reads it. */
export interface FirstAnswers {
  /** A defect the render told for a key: its first answer stays. */
  readonly defect: (key: string, asked: DataContract) => void
  /** The render's own answer, while its committed version still supplies the read. */
  readonly wasShipped: (key: string, asked: DataContract) => boolean
  /** Whether a value is the render's answer to the first read of a key, still good. */
  readonly answersFirstRead: (key: string, asked: DataContract, value: unknown) => boolean
  /** The failure the render answered a key with, as the level's load error. */
  readonly failureOf: (key: string, asked: DataContract, routeId: RouteId) => Option.Option<LoadErrorData>
  /** The render's `no-store` answer of a key, while it is good. */
  readonly onceOf: (key: string, asked: DataContract) => Option.Option<OnceAnswer>
  /** Forgets every answer: the first decision is over, or the session changed. */
  readonly end: () => void
}

/** The answers a render shipped with its document, decided once for every reader. */
export interface InitialAnswers {
  /** An entry of the first screen: put in the cache, or taken as the render's one answer. */
  readonly accept: (
    key: string,
    asked: DataContract,
    received: Received,
    raw: unknown,
  ) => Effect.Effect<Option.Option<unknown>>
  /** A `no-store` answer the render drew the first screen with. */
  readonly acceptOnce: (
    key: string,
    asked: DataContract,
    datum: InitialDatum,
    at: number,
    active: Effect.Effect<boolean>,
  ) => Effect.Effect<Option.Option<unknown>>
  /** A failure the render answered a key with. */
  readonly acceptFailure: (key: string, asked: DataContract, raw: unknown) => Effect.Effect<Option.Option<unknown>>
  readonly first: FirstAnswers
}

/** Decisions shared by layouts and page until the first navigation finishes. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* (
  store: StoreShape,
  adoption: Adoption,
): Effect.fn.Return<InitialAnswers> {
  const clock = yield* Clock.Clock
  // What was decided of each key a render shipped: the first to ask decides (put it,
  // record its failure, take its `no-store` value, or refuse it), and every other
  // level or resource that reads the key takes that decision. Asked again, a refused
  // entry would be judged against a version that already has the write it lost to.
  // Only the initial payload uses this table. Each late reservation owns its own decision.
  type Kind = "held" | "once" | "failure"
  const decisions = new Map<
    string,
    { readonly query: ReadContract; readonly kind: Kind; readonly result: Deferred.Deferred<Option.Option<unknown>> }
  >()
  const decide = (
    key: string,
    asked: DataContract,
    kind: Kind,
    decision: (current: () => boolean) => Effect.Effect<Option.Option<unknown>, CacheStorageError, Scope.Scope>,
  ) =>
    Effect.suspend(() => {
      const query = asked.source.definition
      const matches = Matching.value(kind).pipe(
        Matching.when("failure", () => sameResult),
        Matching.orElse(() => sameData),
      )
      return Option.match(Option.fromUndefinedOr(decisions.get(key)), {
        // Taken already: the same decision, for a reader of the same kind and contract.
        onSome: (existing) =>
          Bool.match(existing.kind === kind && matches(existing.query, query), {
            onTrue: () => Deferred.await(existing.result),
            onFalse: () => Effect.succeedNone,
          }),
        onNone: () => {
          const result = Deferred.makeUnsafe<Option.Option<unknown>>()
          decisions.set(key, { query, kind, result })
          const session = store.ports.cache.current()
          const current = () => decisions.get(key)?.result === result && session === store.ports.cache.current()
          return Effect.onExit(Effect.scoped(decision(current)).pipe(Effect.orElseSucceed(Option.none)), (exit) =>
            Deferred.done(result, exit),
          )
        },
      })
    })

  /** An entry of the first screen: put in the cache, or, by a cache that keeps nothing,
   * taken as the render's one answer for the first decision, as its `no-store` data is. */
  const accept = (key: string, asked: DataContract, received: Received, raw: unknown) =>
    decide(key, asked, "held", (current) =>
      Effect.flatMap(
        store.reserve(key, { keys: received.entry.builtFrom, tags: "loaderTags" in asked ? [] : queryTags(asked) }),
        (reservation) =>
          Effect.map(
            adoption.retain(key, asked, received, raw, reservation, current),
            Option.map((taken) => {
              if (taken.kept) rememberHeld(key, asked, taken.value, received.entry, taken.at)
              else rememberOnce(key, asked, taken.value, true, received.entry, taken.at)
              return taken.value
            }),
          ),
      ),
    )

  type TimedAnswer = {
    readonly value: unknown
    readonly lifetime: Lifetime
    readonly at: number
    readonly staleOnArrival: boolean
  }
  type FirstAnswer =
    | (TimedAnswer & { readonly _tag: "Held"; readonly version: string })
    | (TimedAnswer & { readonly _tag: "Once"; readonly storable: boolean })
    | { readonly _tag: "Failure"; readonly forRoute: (routeId: RouteId) => LoadErrorData }
  const answers = new Map<string, { readonly query: ReadContract; readonly answer: FirstAnswer }>()
  /** The first screen's answer of `key`, for a reader of its data (of its error
   * contract, for a failure). */
  const answerFor = (key: string, asked: DataContract): Option.Option<FirstAnswer> =>
    Option.map(
      Option.filter(Option.fromUndefinedOr(answers.get(key)), (entry) =>
        Matching.value(entry.answer).pipe(
          Matching.tag("Failure", () => sameResult),
          Matching.orElse(() => sameData),
        )(entry.query, asked.source.definition),
      ),
      (entry) => entry.answer,
    )
  const acceptFailure = (key: string, asked: DataContract, raw: unknown) =>
    decide(key, asked, "failure", (current) =>
      Effect.gen(function* () {
        const reservation = yield* store.reserve(key, { tags: "loaderTags" in asked ? [] : queryTags(asked) })
        const error = yield* adoption.failure(key, asked, raw, reservation, current)
        if (Option.isSome(error)) {
          answers.set(key, {
            query: asked.source.definition,
            answer: {
              _tag: "Failure",
              forRoute: (routeId) => new LoadFailed({ routeId, error: error.value }),
            },
          })
        }
        return error
      }),
    )
  const current = (key: string, answer: Extract<FirstAnswer, { _tag: "Held" }>) =>
    Option.exists(store.snapshot(key, answer.value), (stamp) => stamp.version === answer.version)
  const rememberHeld = (
    key: string,
    asked: DataContract,
    value: unknown,
    entry: Pick<ShippedEntry, "lifetime" | "becameStale">,
    at: number,
  ) => {
    const stamp = store.snapshot(key, value)
    if (Option.isSome(stamp) && !answers.has(key)) {
      answers.set(key, {
        query: asked.source.definition,
        answer: {
          _tag: "Held",
          value,
          version: stamp.value.version,
          lifetime: entry.lifetime,
          at,
          staleOnArrival: staleByDesign(entry),
        },
      })
    }
  }
  const rememberOnce = (
    key: string,
    asked: DataContract,
    value: unknown,
    storable: boolean,
    timing: Pick<InitialDatum, "lifetime" | "becameStale">,
    at: number,
  ) => {
    answers.set(key, {
      query: asked.source.definition,
      answer: {
        _tag: "Once",
        value,
        storable,
        lifetime: timing.lifetime ?? spent,
        at,
        staleOnArrival: staleByDesign(timing),
      },
    })
  }
  const first: FirstAnswers = {
    defect: (key: string, asked: DataContract) => {
      // The first answer stays: a defect told after it changes nothing.
      answers.set(
        key,
        answers.get(key) ?? {
          query: asked.source.definition,
          answer: { _tag: "Failure", forRoute: (routeId) => LoadDefect.fromServer(routeId) },
        },
      )
    },
    /** The render's own answer, while its committed version still supplies the read. */
    wasShipped: (key: string, asked: DataContract) => {
      return Option.exists(answerFor(key, asked), (answer) => answer._tag === "Held" && current(key, answer))
    },
    /** Judge the current render's answer by the same clock that received it.
     * An answer stale by design also serves this first decision once. */
    answersFirstRead: (key: string, asked: DataContract, value: unknown) =>
      Option.exists(
        answerFor(key, asked),
        (answer) =>
          answer._tag !== "Failure" &&
          Object.is(value, answer.value) &&
          (answer.staleOnArrival ||
            remainingAt(answer.lifetime, answer.at, clock.currentTimeMillisUnsafe()).freshFor > 0) &&
          Matching.valueTags(answer, { Once: (once) => once.storable, Held: (held) => current(key, held) }),
      ),
    failureOf: (key: string, asked: DataContract, routeId: RouteId): Option.Option<LoadErrorData> => {
      return Option.flatMap(answerFor(key, asked), (answer) =>
        Matching.value(answer).pipe(
          Matching.tag("Failure", ({ forRoute }) => Option.some(forRoute(routeId))),
          Matching.orElse(() => Option.none()),
        ),
      )
    },
    onceOf: (key: string, asked: DataContract) => {
      return Option.filter(
        Option.flatMap(answerFor(key, asked), (answer) =>
          Matching.value(answer).pipe(
            Matching.tag("Once", (once) => Option.some(once)),
            Matching.orElse(() => Option.none()),
          ),
        ),
        // One the cache could keep goes by its lifetime: used up, it is no answer.
        (once) =>
          !once.storable || remainingAt(once.lifetime, once.at, clock.currentTimeMillisUnsafe()).usableFor !== 0,
      )
    },
    end: () => {
      answers.clear()
      decisions.clear()
    },
  }

  const acceptOnce = (
    key: string,
    asked: DataContract,
    datum: InitialDatum,
    at: number,
    active: Effect.Effect<boolean>,
  ) =>
    decide(key, asked, "once", (current) =>
      Effect.gen(function* () {
        const reservation = yield* store.reserve(key, {
          ...datum.observes,
          tags: "loaderTags" in asked ? [] : queryTags(asked),
        })
        const accepted = yield* adoption.once(
          key,
          asked,
          datum,
          reservation,
          Effect.map(active, (live) => live && current()),
        )
        if (Option.isSome(accepted)) rememberOnce(key, asked, accepted.value, datum.storable === true, datum, at)
        return accepted
      }),
    )
  return { accept, acceptOnce, acceptFailure, first }
})
