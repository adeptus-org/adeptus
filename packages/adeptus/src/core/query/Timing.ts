import { Array as Arr, Cause, Clock, Context, Effect, MutableRef, Option, Ref } from "effect"
import type { DataKey } from "../Ids"
import * as Freshness from "../cache/Freshness"
import type { FreshnessMode } from "../cache/Freshness"
import type { Fetch, Metadata } from "./Types"
import { FailedInputs, markNoStore, NoStoreSeen, QueryAttempt, type Read } from "./ReadPolicy"
export type { Read } from "./ReadPolicy"

import { LoadAttempt } from "../store/LoadAttempt"
import { remainingAt } from "../cache/CacheContract"
import type { Lifetime } from "../cache/CacheContract"

/** An entry's timing as its query reads it: what the response said (or its
 * `staleTime`), never drawn stale when the query waits (`whenStale: "wait"`). */
export const timingOf = (
  definition: Metadata,
  said: Option.Option<Freshness.Freshness>,
): Option.Option<Freshness.Freshness> => whenStale[definition.whenStale](said)

/** A response that says nothing of its timing, for a query that waits: kept, and
 * fresh for the query's own time. */
const unsaid: Freshness.Freshness = { freshFor: null, staleFor: 0, keep: true }

const whenStale: {
  readonly [W in Metadata["whenStale"]]: (
    said: Option.Option<Freshness.Freshness>,
  ) => Option.Option<Freshness.Freshness>
} = {
  draw: (said) => said,
  wait: (said) => Option.some({ ...Option.getOrElse(said, () => unsaid), staleFor: 0 }),
}

/**
 * What times the loads of an entry: how it goes (`http`, or by its own time), its own
 * time, and its query when it is a query's entry (its timing is then read as the
 * query says: `whenStale`).
 */
export interface LoadTiming {
  readonly mode: FreshnessMode
  readonly ownMillis: number
  readonly query: Option.Option<Metadata>
}

/** A query's entry is timed as its query says. */
export const queryTiming = (definition: Metadata): LoadTiming => ({
  mode: definition.freshness,
  ownMillis: ownMillisOf(definition),
  query: Option.some(definition),
})

/**
 * The loads of one read of the store, timed: the one way a read is timed, a route's,
 * a resource's or `get`'s.
 *
 * The store may make a load more than once (its key was made old in flight). Each
 * `attempt` is heard by itself: what its response says (handed to the `respond` it is
 * given, for a source that goes by HTTP) and what the entries it reads allow
 * (`tracking`). `freshness` is what the store asks as it commits an answer: the
 * timing of the attempt that brought it. What an attempt the store dropped said of
 * its timing is never the next one's, whenever it says it.
 */
export interface TimedLoad {
  readonly attempt: <A, E, R>(
    run: (respond: Fetch["respond"], cache: RequestCache) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>
  readonly freshness: () => Option.Option<Freshness.Freshness>
}

/** What one attempt heard of how long its entry lasts. */
interface Hearing {
  /** What its response said. */
  readonly said: MutableRef.MutableRef<Option.Option<Freshness.Freshness>>
  /** What the entries it read allow (`tracking`'s `bound`). */
  readonly bound: MutableRef.MutableRef<Option.Option<Freshness.Freshness>>
}

const hearing = (): Hearing => ({
  said: MutableRef.make(Option.none<Freshness.Freshness>()),
  bound: MutableRef.make(Option.none<Freshness.Freshness>()),
})

/** The loads of one read of `key`, each attempt heard by itself. */
export const timedLoad = (key: DataKey, timing: LoadTiming): TimedLoad => {
  const latest = MutableRef.make(hearing())
  const freshness = (heard: Hearing) => {
    const said = MutableRef.get(heard.said)
    return Freshness.combined(
      Option.match(timing.query, { onNone: () => said, onSome: (definition) => timingOf(definition, said) }),
      MutableRef.get(heard.bound),
    )
  }
  return {
    attempt: (run) =>
      Effect.gen(function* () {
        const owner = yield* LoadAttempt
        const seen = yield* NoStoreSeen
        // Heard by itself: an attempt writes what it hears where only it does.
        const mine = hearing()
        MutableRef.set(latest, mine)
        const respond: Fetch["respond"] = (response) => {
          // A query timed by its own `staleTime` takes nothing else of the response's
          // timing, but a `no-store` it always takes: what nobody may keep is never kept.
          const said = Freshness.fromResponse(response)
          if (Option.exists(said, (policy) => !policy.keep)) markNoStore(seen)
          MutableRef.update(mine.said, (prior) =>
            Freshness.combined(
              prior,
              Option.filter(said, (policy) => timing.mode === "http" || !policy.keep),
            ),
          )
        }
        const { bound, data, revisions, inputs, recovered } = yield* capture(
          timing.ownMillis,
          mine.said,
          run(respond, owner?.cache ?? "default"),
        )
        MutableRef.set(mine.bound, bound)
        // Told to the store's load of this key, which commits it with what it read.
        if (owner !== undefined && owner.key === key)
          owner.complete({ reads: revisions, inputs, recovered, freshness: freshness(mine) })
        return data
      }),
    freshness: () => freshness(MutableRef.get(latest)),
  }
}

/** The shorter of two lifetimes: fresh, and usable, for as long as both are. One
 * usable for as long as nothing replaces it (`null`) leaves it to the other. */
export const shorterLifetime = (a: Lifetime, b: Lifetime): Lifetime => ({
  freshFor: Math.min(a.freshFor, b.freshFor),
  usableFor: Option.getOrNull(
    Option.map(
      Option.liftPredicate(
        Arr.getSomes([Option.fromNullOr(a.usableFor), Option.fromNullOr(b.usableFor)]),
        Arr.isReadonlyArrayNonEmpty,
      ),
      (each) => Math.min(...each),
    ),
  ),
})

/** Only consecutive loads advance the observed revision. A write or expiry
 * in between must remain visible at commit, including across recovered errors. */
export const mergeRead = (prior: Read | undefined, latest: Read): Read => {
  if (!prior) return latest
  const at = Math.max(prior.at, latest.at)
  return {
    previous: prior.previous,
    version: latest.previous === prior.version ? latest.version : prior.version,
    keep: prior.keep && latest.keep,
    inputs: Arr.dedupe([...prior.inputs, ...latest.inputs]),
    lifetime: shorterLifetime(remainingAt(prior.lifetime, prior.at, at), remainingAt(latest.lifetime, latest.at, at)),
    at,
  }
}

/** A failed key has no revision of its own. Its successful inputs still do. */
export const observeFailure = Effect.fnUntraced(function* (
  key: DataKey,
  tags: ReadonlyArray<string>,
  cause: Cause.Cause<unknown>,
) {
  if (Option.isNone(Cause.findErrorOption(cause))) return
  const inputs = Context.getOrUndefined(Cause.annotations(cause), FailedInputs)
  if (inputs?.noStore) markNoStore(yield* NoStoreSeen)
  const parent = yield* Effect.serviceOption(QueryAttempt)
  if (Option.isNone(parent)) return
  if (inputs?.noStore) yield* Ref.set(parent.value.remote, Option.some(notKept))
  MutableRef.update(parent.value.recovered, (names) => [...names, key, ...tags, ...(inputs?.names ?? [])])
  if (inputs?.reads.size)
    yield* Ref.update(parent.value.reads, (seen) => {
      const merged = new Map(seen)
      for (const [name, read] of inputs.reads) merged.set(name, mergeRead(seen.get(name), read))
      return merged
    })
})

/** How long what was built from these reads may be reused, at `now`: no longer than
 * its own time or than what each entry it read has left by then, and not at all past
 * one `no-store`. */
export const boundByReads = (
  read: ReadonlyMap<string, Read>,
  ownMillis: number,
  now: number,
): Option.Option<Freshness.Freshness> => {
  const reads = [...read.values()]
  return bound(
    reads,
    reads.map((one) => remainingAt(one.lifetime, one.at, now)),
    ownMillis,
  )
}

/** Read from one entry that may not be kept: neither is what was built from it. */
const notKept: Freshness.Freshness = { freshFor: 0, staleFor: 0, keep: false }

/** The bound of what was built from these reads, by the time each entry read has
 * left: none when it read nothing. */
const bound = (
  reads: ReadonlyArray<Read>,
  lifetimes: ReadonlyArray<{ readonly freshFor: number; readonly usableFor: number | null }>,
  ownMillis: number,
): Option.Option<Freshness.Freshness> =>
  Option.map(Option.liftPredicate(reads, Arr.isReadonlyArrayNonEmpty), (some) => {
    if (some.some((read) => !read.keep)) return notKept
    const fresh = Math.min(ownMillis, ...lifetimes.map((lifetime) => lifetime.freshFor))
    const usable = Math.min(
      Number.POSITIVE_INFINITY,
      ...Arr.getSomes(lifetimes.map((lifetime) => Option.fromNullishOr(lifetime.usableFor))),
    )
    return { freshFor: fresh, staleFor: Math.max(0, usable - fresh), keep: true }
  })

/**
 * Runs the load of a key noting what it reads (each `get`, through `read`): the
 * store hears what the key was built from, so a later change to one of them makes it
 * old, and its timing is bounded by theirs. `ownMillis`: its own time, if it has one.
 */
const capture = <A, E, R>(ownMillis: number, said: Hearing["said"], run: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const reads = yield* Ref.make<ReadonlyMap<string, Read>>(new Map())
    const remote = yield* Ref.make(Option.none<Freshness.Freshness>())
    const recovered = MutableRef.make<ReadonlyArray<string>>([])
    const data = yield* Effect.provideService(run, QueryAttempt, { reads, remote, recovered }).pipe(
      Effect.catchCause((cause) =>
        Effect.gen(function* () {
          const observed = yield* Ref.get(reads)
          const names = MutableRef.get(recovered)
          const noStore = Option.exists(
            Freshness.combined(MutableRef.get(said), yield* Ref.get(remote)),
            (policy) => !policy.keep,
          )
          if ((!names.length && !observed.size && !noStore) || Cause.hasInterruptsOnly(cause))
            return yield* Effect.failCause(cause)
          return yield* Effect.failCause(
            Cause.annotate(cause, Context.make(FailedInputs, { reads: observed, names, noStore }), { overwrite: true }),
          )
        }),
      ),
    )
    const read = yield* Ref.get(reads)
    const revisions = new Map([...read].map(([dep, { version }]) => [dep, version]))
    const inputs = Arr.dedupe([...read].flatMap(([key, dep]) => [key, ...dep.inputs]))
    const local = boundByReads(read, ownMillis, yield* Clock.currentTimeMillis)
    return {
      data,
      bound: Freshness.combined(local, yield* Ref.get(remote)),
      revisions,
      inputs,
      recovered: Arr.dedupe(MutableRef.get(recovered)).filter((name) => !inputs.includes(name)),
    }
  })

/** A query's own time: its `staleTime`; none past what it reads when it has none. */
export const ownMillisOf = (definition: Metadata): number => ownMillis[definition.freshness](definition)

const ownMillis: { readonly [M in FreshnessMode]: (definition: Metadata) => number } = {
  staleTime: (definition) => definition.staleMillis,
  http: () => Number.POSITIVE_INFINITY,
}
