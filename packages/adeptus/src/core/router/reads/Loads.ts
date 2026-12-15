import { Array as Arr, Boolean as Bool, Context, Effect, Match as Matching, Option, Result, Schema } from "effect"
import * as FetchStatus from "../../inspector/FetchStatus"
import { checkedFailure } from "../../query/Read"
import { queryTiming, revalidating, timedLoad } from "../../query/Timing"
import type { LoadTiming } from "../../query/Timing"
import { fromPorts } from "../../store/Store"
import { cacheFailureOwner, cacheOwner } from "../../cache/CacheKey"
import type { CacheRead } from "../../store/Store"
import type { VersionedRead } from "../../cache/CacheLookup"
import { runLoader } from "../../route/Route"
import { dataKeyOf } from "./Addresses"
import { asLoadError } from "../screen/Failures"
import { ReadContract, type KeyRead } from "./Shapes"
import { dataCodecOf, queryAt, queryTags } from "./Queries"
import { Lifetimes, owned } from "../session/Generations"
import { BranchServices } from "../session/Branches"
import { JournalWriter } from "../../journal/Writer"
import * as Json from "../../journal/Json"
import { ChaosError, RouterChaos } from "../../inspector/Chaos"
import { RecordedAnswers } from "../../replay/Answers"
import type { Found, LoadErrorData } from "../screen/State"
import * as Wiring from "../../effect/Wiring"

// How a route's address and a resource's key are read through the store: the one cache.

/** How the engine reads a key or an address through the store. */
export interface Loads {
  /** Reads a key through the store, with the loader's services and an abort signal for
   * it, and its failures as the route's typed load errors. */
  readonly readKey: (read: KeyRead, force: boolean) => Effect.Effect<VersionedRead, LoadErrorData>
  /** Reads a match's own data at an address (with a form's fields, for an action's
   * reload), forced past what the store holds or not. */
  readonly read: (
    found: Found,
    url: URL,
    formData: Option.Option<FormData>,
    force: boolean,
  ) => Effect.Effect<CacheRead, LoadErrorData>
}

/** Reads a route's data and its resources' keys through the store, each load with its
 * level's services and the scopes it borrows held until it ends. */
export const make = /*#__PURE__*/ Effect.gen(function* () {
  const store = yield* fromPorts
  const { generation } = yield* Lifetimes
  const { runLoad, branchesOf, borrow } = yield* BranchServices
  const journal = yield* JournalWriter
  const observe = yield* FetchStatus.loader
  const answers = yield* RecordedAnswers
  const chaos = yield* RouterChaos
  /** Reads a key through the store, with the loader's services and an abort
   * signal for it, and its failures as the route's typed load errors. */
  const readKey = (read: KeyRead, force: boolean): ReturnType<typeof readMade> =>
    Option.match(read.keyError, {
      onSome: Effect.fail,
      onNone: () => readMade(read, force),
    })
  const readMade = (read: KeyRead, force: boolean) => {
    const found = read.owner
    const owner = generation()
    // In a scope of its own, closed when the load ends: what the loader acquires is
    // released then, not when the router stops, and its signal is aborted with it.
    const task = runLoad(found, (signal) => read.load(signal, force))
    // A plain loader's dataSchema validates its shared memory key. Only a query opts its value into storage.
    const { claim, evidence, checkFailure } = ReadContract.$match(read.contract, {
      Query: ({ definition }) => ({
        claim: Effect.void,
        evidence: { [cacheOwner]: definition.success.ast, schema: definition.success },
        checkFailure: (error: unknown) => checkedFailure(definition, error),
      }),
      Loader: ({ schema }) => ({
        claim: Option.match(schema, {
          onNone: () => Effect.void,
          onSome: (codec) => store.claim(read.key, codec.ast, codec),
        }),
        evidence: {
          [cacheOwner]: Option.match(schema, { onNone: () => found.route.descriptor, onSome: (codec) => codec.ast }),
          [cacheFailureOwner]: found.route.descriptor,
        },
        checkFailure: (error: unknown) => Effect.fail(error),
      }),
    })
    return Effect.andThen(
      claim,
      store.read(read.key, {
        staleMillis: read.staleMillis,
        force,
        ...evidence,
        freshness: read.freshness,
        tags: read.tags,
        // A shared Store load may outlive its first reader. Hold the services
        // in the loader fiber itself until its last use.
        load: Arr.match(branchesOf(found), {
          onEmpty: () => task,
          onNonEmpty: (leases) => owned(owner.scope, Effect.scoped(Effect.andThen(borrow(leases), task))),
        }),
      }),
    ).pipe(
      Effect.catch((error) =>
        Matching.value(error).pipe(Matching.when(Schema.is(ChaosError), Effect.die), Matching.orElse(checkFailure)),
      ),
      Effect.catchCause(asLoadError(found.route.id)),
    )
  }

  const read = (
    found: Found,
    url: URL,
    formData: Option.Option<FormData>,
    force: boolean,
  ): Effect.Effect<CacheRead, LoadErrorData> => {
    // A route that reads a query reads its entry as any data, with the query's timing,
    // tags and schema: the store is the one cache.
    const asked = queryAt(found)
    const query = Option.map(asked, (asked) => asked.source.definition)
    const key = dataKeyOf(found, url)
    // Each load timed by itself: by what its response says (for a route that goes by
    // HTTP) and by what the queries it read allow, if it read any. A query's entry
    // is timed as its query reads it (`whenStale`).
    const timed = timedLoad(
      key,
      Option.match(query, {
        onNone: (): LoadTiming => ({
          mode: found.route.freshness,
          ownMillis: found.route.staleMillis,
          query: Option.none(),
        }),
        onSome: queryTiming,
      }),
    )
    // A load of data memory has held is a revalidation.
    const cache = revalidating(force || store.knows(key))
    const codec = dataCodecOf(found)
    /** What a replay recorded for this key, as its loader answered it then: in as long. */
    const recorded = (signal: AbortSignal) =>
      Option.match(answers.next(key), {
        onNone: () => call(signal),
        onSome: (answer) =>
          Effect.andThen(
            Effect.sleep(answer.millis),
            Matching.value(answer).pipe(
              // Stopped then: stopped now by whatever stops it again (a newer navigation).
              Matching.when({ outcome: "interrupted" }, () => Effect.never),
              Matching.when({ outcome: "failure" }, (failed) => Effect.fail(failed.error)),
              Matching.orElse((answered) =>
                Option.match(Option.fromUndefinedOr(answered.data), {
                  onSome: (data) => Json.decode(codec, data),
                  // Not recorded as JSON: the loader answers it again.
                  onNone: () => call(signal),
                }),
              ),
            ),
          ),
      })
    const call = (signal: AbortSignal) =>
      timed.attempt((respond) =>
        runLoader(found.prepared, {
          params: found.params,
          search: found.search,
          url,
          signal,
          formData: Option.getOrNull(formData),
          cache,
          respond,
        }),
      )
    let loaded = false
    return readKey(
      {
        owner: found,
        key,
        keyError: Result.getFailure(found.prepared),
        staleMillis: Option.match(query, {
          onNone: () => found.route.staleMillis,
          onSome: (query) => query.staleMillis,
        }),
        // What it reads (a load of its own, or a query built from others): the store
        // hears it, so a later change to one of them makes this old, and it is
        // kept for no longer than they are (`no-store` in one: by nobody).
        load: (signal) => {
          loaded = true
          const effect = recorded(signal)
          return journal.loader(
            { route: found.route.id, key },
            codec,
          )(({ wait, report }) => {
            const work = Bool.match(chaos.enabled, {
              onFalse: () => effect,
              onTrue: () => chaos.intercept("loader", found.route.id, key, wait)(effect),
            })
            return observe(work, report)
          })
        },
        contract: Option.match(query, {
          onNone: () => ReadContract.Loader({ schema: codec }),
          onSome: (definition) => ReadContract.Query({ definition }),
        }),
        freshness: timed.freshness,
        // What the data answers to besides its key, for an action's `invalidates`. A
        // query's entries answer to the query (`invalidate()`) and to its own tags.
        tags: (data) =>
          Option.match(asked, {
            onNone: () => found.route.tagsOf(found.params, data, found.search),
            onSome: queryTags,
          }),
      },
      force,
    ).pipe(
      Effect.tap((answer) =>
        Effect.when(
          journal.write({ _tag: "CacheHit", route: found.route.id, key, stale: answer.lifetime.freshFor <= 0 }),
          Effect.sync(() => !loaded),
        ),
      ),
      journal.operations.load(key),
      Effect.withSpan(
        "Router.load",
        { attributes: { route: found.route.id, key, force } },
        { captureStackTrace: false },
      ),
    )
  }
  return KeyReads.of({ readKey, read })
})

/** How the engine reads a key or an address through the store: the one piece that runs
 * the app's loaders, with their services, built for this router only. */
export class KeyReads extends /*#__PURE__*/ Context.Service<KeyReads, Loads>()("adeptus/router/KeyReads") {}

/** Every read through this router's store, with the services of its branch. */
export const piece = /*#__PURE__*/ Wiring.piece(KeyReads, make)
