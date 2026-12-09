import { Array as Arr, Boolean as Bool, Context, Effect, MutableRef, Option, Ref } from "effect"
import * as Freshness from "../Freshness"
import type { FreshnessMode } from "../Route"
import type { Fetch, Metadata } from "../Query"
import { LoadAttempt } from "../store/LoadAttempt"
import type { CacheRead, StoreShape } from "../Store"

/** An entry's timing as its query reads it: what the response said (or its
 * `staleTime`), never drawn stale when the query waits (`whenStale: "wait"`). */
export const timingOf = (definition: Metadata, said: Option.Option<Freshness.Freshness>): Option.Option<Freshness.Freshness> =>
  whenStale[definition.whenStale](said)

/** A response that says nothing of its timing, for a query that waits: kept, and
 * fresh for the query's own time. */
const unsaid: Freshness.Freshness = { freshFor: null, staleFor: 0, keep: true }

const whenStale: { readonly [W in Metadata["whenStale"]]: (said: Option.Option<Freshness.Freshness>) => Option.Option<Freshness.Freshness> } = {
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
  readonly attempt: <A, E, R>(run: (respond: Fetch["respond"]) => Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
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
export const timedLoad = (store: StoreShape, key: string, timing: LoadTiming): TimedLoad & {
  readonly accepted: (answer: CacheRead) => Effect.Effect<void>
} => {
  const latest = MutableRef.make(hearing())
  let legacy: { readonly data: unknown; readonly reads: ReadonlyMap<string, string> } | undefined
  const freshness = (heard: Hearing) => {
    const said = MutableRef.get(heard.said)
    return Freshness.combined(
      Option.match(timing.query, { onNone: () => said, onSome: (definition) => timingOf(definition, said) }),
      MutableRef.get(heard.bound),
    )
  }
  return {
    attempt: (run) =>
      Effect.gen(function*() {
        const owner = yield* LoadAttempt
        // Heard by itself: an attempt writes what it hears where only it does.
        const mine = hearing()
        MutableRef.set(latest, mine)
        let remote: Option.Option<Freshness.Freshness> = Option.none()
        const respond: Fetch["respond"] = Object.assign((response: Response | Headers) => {
          MutableRef.set(mine.said, Option.filter(Freshness.fromResponse(response), () => timing.mode === "http"))
        }, { restrict: (bound: Freshness.Freshness) => { remote = Freshness.combined(remote, Option.some(bound)) } })
        const { bound, data, revisions } = yield* capture(store, timing.ownMillis, run(respond))
        MutableRef.set(mine.bound, Freshness.combined(bound, remote))
        if (owner?.key === key) owner.complete({ reads: revisions, freshness: () => freshness(mine) })
        else legacy = { data, reads: revisions }
        return data
      }),
    freshness: () => freshness(MutableRef.get(latest)),
    // A custom Store may implement the original read/subscribe API. It can
    // attach edges only after accepting the load and while it holds that value.
    accepted: (answer) => Effect.suspend(() => {
      const candidate = legacy
      legacy = undefined
      if (!candidate || answer.source !== "network" || !Object.is(answer.data, candidate.data)) return Effect.void
      // A one-shot answer can still be visible after its window closes. A
      // reusable replacement, however, must not acquire this attempt's edges.
      if (answer.keep && Option.isSome(store.peek(key))) {
        const stamp = store.snapshot(key, answer.data)
        if (Option.isNone(stamp) || (answer.version !== undefined && stamp.value.version !== answer.version)) return Effect.void
      }
      return store.dependOn(key, candidate.reads)
    }),
  }
}

/** Where the entries a load reads are told, when someone listens: a server's render
 * ships a load's output for no longer than the shortest of what it read. */
export const Reads = Context.Reference<Option.Option<Ref.Ref<ReadonlyMap<string, Read>>>>("effect-router/QueryReads", {
  defaultValue: () => Option.none(),
})

/** What a load read of one entry: whether it may be kept, and its version then. */
export interface Read {
  /** False for a Store adapter that cannot stamp the value it returned. */
  readonly stamped?: boolean
  readonly keep: boolean
  readonly version: string
}

/** How long what was built from these reads may be reused: no longer than its own
 * time or than any entry it read, and not at all past one `no-store`. */
export const boundByReads = (store: StoreShape, read: ReadonlyMap<string, Read>, ownMillis: number): Effect.Effect<Option.Option<Freshness.Freshness>> =>
  Effect.map(
    Effect.forEach([...read.keys()], (key) => Effect.map(store.lifetime(key), Option.getOrElse(() => spent))),
    (lifetimes) => bound([...read.values()], lifetimes, ownMillis),
  )

/** What an entry read has left once memory may no longer reuse it (`must-revalidate`
 * at `max-age=0`, or no longer held): nothing, and so neither has what was built from it. */
const spent = { freshFor: 0, usableFor: 0 }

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
    if (some.some((read) => read.stamped === false)) return { freshFor: 0, staleFor: 0, keep: true }
    const fresh = Math.min(ownMillis, ...lifetimes.map((lifetime) => lifetime.freshFor))
    const usable = Math.min(Number.POSITIVE_INFINITY, ...Arr.getSomes(lifetimes.map((lifetime) => Option.fromNullishOr(lifetime.usableFor))))
    return { freshFor: fresh, staleFor: Math.max(0, usable - fresh), keep: true }
  })

/**
 * Runs the load of a key noting what it reads (each `get`, through `read`): the
 * store hears what the key was built from, so a later change to one of them makes it
 * old, and its timing is bounded by theirs. `ownMillis`: its own time, if it has one.
 */
const capture = <A, E, R>(store: StoreShape, ownMillis: number, run: Effect.Effect<A, E, R>) =>
  Effect.gen(function*() {
    const reads = yield* Ref.make<ReadonlyMap<string, Read>>(new Map())
    const data = yield* Effect.provideService(run, Reads, Option.some(reads))
    const read = yield* Ref.get(reads)
    const revisions = new Map([...read].map(([dep, { version }]) => [dep, version]))
    return { data, bound: yield* boundByReads(store, read, ownMillis), keys: new Set(read.keys()), revisions }
  })

/** Tracks an independently managed load. Store-owned attempts defer publication
 * to the commit that installs their result. */
export const tracking = <A, E, R>(store: StoreShape, key: string, ownMillis: number, run: Effect.Effect<A, E, R>) =>
  Effect.gen(function*() {
    const owner = yield* LoadAttempt
    const { data, bound, keys, revisions } = yield* capture(store, ownMillis, run)
    if (owner?.key === key) owner.complete({ reads: revisions })
    else yield* store.dependOn(key, revisions)
    return { data, bound, keys }
  })

/** How a fetch asks the browser's HTTP cache: to check with the server when the data
 * is loaded again (memory has held it, or the read forces it), to answer by its own
 * rules otherwise. */
export const revalidating = (again: boolean): RequestCache =>
  Bool.match(again, { onTrue: (): RequestCache => "no-cache", onFalse: (): RequestCache => "default" })

/** A query's own time: its `staleTime`; none past what it reads when it has none. */
export const ownMillisOf = (definition: Metadata): number => ownMillis[definition.freshness](definition)

const ownMillis: { readonly [M in FreshnessMode]: (definition: Metadata) => number } = {
  staleTime: (definition) => definition.staleMillis,
  http: () => Number.POSITIVE_INFINITY,
}
