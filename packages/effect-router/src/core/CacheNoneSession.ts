import { Boolean as Bool, Effect, MutableRef, Option } from "effect"
import type { CacheSession, CacheShape, Landed } from "./CachePort"
import { cacheOwner, contractMismatch } from "./CacheKey"
import { Lookup } from "./CacheLookup"
import type { Freshness } from "./Freshness"
import { queryNameOfKey, tagOf } from "./query/Key"
import type { Lifetime, ReadOptions } from "./CacheContract"

/** How many times a load made old in flight begins again before it settles for its answer. */
const MAX_RELOADS = 3

/** How long what it knows of a key nobody retains is kept after it was last used. */
export const IDLE_MILLIS = 5 * 60 * 1_000

/** The time an answer has left as it lands: what its response said, or its reader's
 * own time where it said nothing; usable for as long as nothing replaces it, unsaid. */
const lifetimeOf = (said: Option.Option<Freshness>, staleMillis: number): Lifetime => {
  const freshFor = Option.getOrElse(Option.flatMapNullishOr(said, (said) => said.freshFor), () => staleMillis)
  return {
    freshFor,
    usableFor: Option.getOrNull(Option.filter(Option.map(said, (said) => freshFor + said.staleFor), Number.isFinite)),
  }
}

/** What it knows of a key while somebody uses it: the contract its readers share, and
 * what its last answer answers to (its tags) and was built from. */
interface Known {
  readonly owner: Option.Option<object>
  readonly tags: ReadonlyArray<string>
  readonly builtFrom: ReadonlyArray<string>
  readonly families: ReadonlyArray<string>
  readonly usedAt: number
}

/** A session's read contracts, dependencies and in-flight invalidations. Reads pin this
 * generation at their start, so a late observer can only modify its own metadata. */
export const generation = (now: () => number, retained: (key: string) => boolean) => {
  const known = new Map<string, Known>()
  const readers = new Map<string, number>()
  // When each load in flight began, and when each name was made old, by one clock.
  const ticks = MutableRef.make(0)
  const begun = new Map<string, { readonly tick: number; readonly producing: () => boolean }>()
  const expiredAt = new Map<string, number>()

  const knownOf = (key: string): Known =>
    Option.getOrElse(Option.fromUndefinedOr(known.get(key)), (): Known => ({ owner: Option.none(), tags: [], builtFrom: [], families: [], usedAt: now() }))
  const used = (key: string, change: (was: Known) => Known) => known.set(key, { ...change(knownOf(key)), usedAt: now() })

  const settled = (key: string) => {
    const attempt = begun.get(key)
    if (attempt && !attempt.producing()) begun.delete(key)
    if (begun.size === 0) expiredAt.clear()
  }

  /** Keep the whole dependency chain of every live root, even when only its
   * outermost value is on screen. Iterating the growing set also handles cycles. */
  const forget = (idleOnly: boolean) => {
    for (const key of begun.keys()) settled(key)
    const at = now()
    const live = new Set<string>()
    for (const [key, was] of known) {
      if (retained(key) || readers.has(key) || begun.has(key) || (idleOnly && at - was.usedAt < IDLE_MILLIS)) live.add(key)
    }
    for (const key of live) {
      for (const input of known.get(key)?.builtFrom ?? []) live.add(input)
    }
    for (const key of known.keys()) {
      if (!live.has(key)) known.delete(key)
    }
  }

  /** A reader's contract for the key: the first one claims it, another one is refused. */
  const claim = (key: string, owner: object) => Effect.suspend(() => {
    const was = knownOf(key)
    return Option.match(was.owner, {
      onNone: () => Effect.sync(() => used(key, (was) => ({ ...was, owner: Option.some(owner) }))),
      onSome: (claimed) =>
        Bool.match(claimed === owner, {
          onTrue: () => Effect.sync(() => used(key, (was) => was)),
          onFalse: () => Effect.die(contractMismatch(key)),
        }),
    })
  })
  const checkReader = (key: string, options: ReadOptions) =>
    Option.match(Option.orElse(Option.fromUndefinedOr(options[cacheOwner]), () => Option.fromUndefinedOr(options.schema?.ast)), {
      onNone: () => Effect.void,
      onSome: (owner) => claim(key, owner),
    })

  /** Whether one of the names was made old after the load that began at `from`. */
  const madeOldSince = (names: ReadonlyArray<string>, from: number) =>
    names.some((name) => (expiredAt.get(name) ?? 0) > from)

  const session: CacheSession = {
    lookup: (key, options) => Effect.as(checkReader(key, options), Lookup.Network()),
    begin: (key, producing = () => readers.has(key)) => Effect.sync(() => {
      const tick = MutableRef.incrementAndGet(ticks)
      begun.set(key, { tick, producing })
      return tick
    }),
    joinable: (key) => !madeOldSince([key], begun.get(key)?.tick ?? Number.POSITIVE_INFINITY),
    commit: (key: string, options: ReadOptions, landing) => Effect.sync(() => {
      const tags = options.tags?.(landing.data) ?? []
      const reads = [...landing.reads.keys()]
      // A parent may already have sampled an input when its first load is invalidated.
      const inputs = landing.inputs ?? reads
      if (madeOldSince([key, ...tags, ...inputs], landing.from) && landing.retries < MAX_RELOADS) return Option.none<Landed>()
      if (begun.get(key)?.tick === landing.from) begun.delete(key)
      settled(key)
      used(key, (was) => ({ ...was, tags, builtFrom: inputs, families: [] }))
      return Option.some<Landed>({
        data: landing.data,
        keep: false,
        storable: Option.getOrElse(Option.map(landing.said, (said) => said.keep), () => true),
        version: "",
        lifetime: lifetimeOf(landing.said, options.staleMillis),
        at: now(),
        builtFrom: reads,
        inputs,
      })
    }),
    reading: (key, by) => Effect.sync(() => {
      const count = (readers.get(key) ?? 0) + by
      if (count > 0) {
        readers.set(key, count)
        return
      }
      readers.delete(key)
      settled(key)
    }),
  }

  const expire = (names: ReadonlyArray<string>) => {
    forget(true)
    const wanted = new Set(names)
    const hits = new Set<string>()
    const parents = new Map<string, Set<string>>()
    for (const [key, was] of known) {
      if (wanted.has(key) || was.tags.some((tag) => wanted.has(tag))) hits.add(key)
      for (const input of [...was.builtFrom, ...was.families.map(tagOf)]) {
        const subscribed = parents.get(input) ?? new Set<string>()
        subscribed.add(key)
        parents.set(input, subscribed)
      }
    }
    const keys = new Set([...names, ...hits])
    for (const key of keys) {
      for (const input of [key, ...Option.toArray(Option.map(queryNameOfKey(key), tagOf))]) {
        for (const parent of parents.get(input) ?? []) {
          hits.add(parent)
          keys.add(parent)
        }
      }
    }
    // Marked only while something loads: what began after it reads the change.
    if (begun.size > 0) for (const name of keys) expiredAt.set(name, MutableRef.incrementAndGet(ticks))
    return { hits: [...hits], keys: [...keys] }
  }

  const hydrated: Pick<CacheShape, "adopt" | "revoke"> = {
    // The screen can consume the shipped value once. Keep the metadata it will
    // need for invalidation even though this cache does not adopt the value.
    adopt: (key, _data, options) => Effect.sync(() => {
      if (!options.ifVersion) used(key, (was) => ({ ...was, tags: options.tags ?? [], builtFrom: options.builtFrom ?? [], families: [] }))
      return false
    }),
    revoke: (key, version, observed = {}) => Effect.sync(() => {
      if (version !== "") return false
      used(key, (was) => ({ ...was, tags: observed.tags ?? [], builtFrom: observed.keys ?? [], families: observed.queries ?? [] }))
      return true
    }),
  }
  return { session, claim, forget, expire, ...hydrated }
}
