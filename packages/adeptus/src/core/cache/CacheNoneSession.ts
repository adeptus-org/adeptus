import { Boolean as Bool, Effect, MutableRef, Option } from "effect"
import { singleUse, immediate } from "./Reservation"
import type { CacheSession, CacheShape, Reservation, Landed } from "./CachePort"
import { cacheOwner, contractMismatch } from "./CacheKey"
import { Lookup } from "./CacheLookup"
import { tagOf } from "../query/Key"
import { queryTags, type ReadOptions, type VersionToken } from "./CacheContract"
import { admission, expiryNames, expiryOf, landingTags } from "./Coherence"

/** How long what it knows of a key nobody retains is kept after it was last used. */
export const IDLE_MILLIS = 5 * 60 * 1_000

/** What it knows of a key while somebody uses it: the contract its readers share, and
 * what its last answer answers to (its tags) and was built from. */
interface Known {
  readonly revision: VersionToken
  readonly owner: Option.Option<object>
  readonly tags: ReadonlyArray<string>
  readonly builtFrom: ReadonlyArray<string>
  readonly families: ReadonlyArray<string>
  readonly usedAt: number
}

/** A session's read contracts, dependencies and in-flight invalidations. Reads pin this
 * generation at their start, so a late observer can only modify its own metadata. */
export const generation = (now: () => number, retained: (key: string) => boolean, current: () => boolean) => {
  const known = new Map<string, Known>()
  const readers = new Map<string, number>()
  // When each load in flight began, and when each name was made old, by one clock.
  const ticks = MutableRef.make(0)
  const begun = new Map<string, number>()
  const expiredAt = new Map<string, number>()
  // A revision marks validity, not retention. Unlike the short-lived ticks
  // used by commit, it survives the last producer for the life of the key.
  const version = (key: string) => known.get(key)?.revision ?? ""

  const knownOf = (key: string): Known =>
    Option.getOrElse(Option.fromUndefinedOr(known.get(key)), (): Known => ({
      revision: "",
      owner: Option.none(),
      tags: [],
      builtFrom: [],
      families: [],
      usedAt: now(),
    }))
  const used = (key: string, change: (was: Known) => Known) =>
    known.set(key, { ...change(knownOf(key)), usedAt: now() })

  /** A load of `key` nobody produces for any more is over; with none left, what was
   * made old meanwhile no longer matters. */
  const settled = () => {
    if (begun.size === 0 && readers.size === 0) expiredAt.clear()
  }

  /** Keep the whole dependency chain of every live root, even when only its
   * outermost value is on screen. Iterating the growing set also handles cycles. */
  const forget = (idleOnly: boolean) => {
    const at = now()
    const live = new Set(
      Array.from(known)
        .filter(
          ([key, was]) =>
            retained(key) || readers.has(key) || begun.has(key) || (idleOnly && at - was.usedAt < IDLE_MILLIS),
        )
        .map(([key]) => key),
    )
    for (const key of live) {
      for (const input of known.get(key)?.builtFrom ?? []) live.add(input)
    }
    Array.from(known.keys())
      .filter((key) => !live.has(key))
      .forEach((key) => known.delete(key))
  }

  /** A reader's contract for the key: the first one claims it, another one is refused. */
  const claim = (key: string, owner: object) =>
    Effect.suspend(() => {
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
    Option.match(
      Option.orElse(Option.fromUndefinedOr(options[cacheOwner]), () => Option.fromUndefinedOr(options.schema?.ast)),
      {
        onNone: () => Effect.void,
        onSome: (owner) => claim(key, owner),
      },
    )

  /** Whether one of the names was made old after the load that began at `from`. */
  const madeOldSince = (names: ReadonlyArray<string>, from: number) =>
    names.some((name) => (expiredAt.get(name) ?? 0) > from)

  const session: CacheSession = {
    isCurrent: (key, expected) => version(key) === expected,
    lookup: (key, options) =>
      Effect.gen(function* () {
        yield* checkReader(key, options)
        const tags = options[queryTags]
        if (tags) used(key, (was) => (was.tags.length ? was : { ...was, tags }))
        return Lookup.Network()
      }),
    begin: (key) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const tick = MutableRef.incrementAndGet(ticks)
          begun.set(key, tick)
          return tick
        }),
        (tick) =>
          Effect.sync(() => {
            if (begun.get(key) === tick) begun.delete(key)
            settled()
          }),
      ),
    joinable: (key) => !madeOldSince([key], begun.get(key) ?? Number.POSITIVE_INFINITY),
    commit: (key: string, options: ReadOptions, landing) =>
      Effect.sync(() => {
        const tags = landingTags(options, landing)
        const reads = [...landing.reads.keys()]
        // A parent may already have sampled an input when its first load is invalidated.
        const inputs = landing.inputs ?? reads
        // Made old while it loaded: loaded again (a few times at most), not landed.
        const obsolete = madeOldSince([...expiryNames(key, tags), ...inputs], landing.from)
        return Option.map(admission(landing, options.staleMillis, obsolete), ({ storable, lifetime }): Landed => {
          used(key, (was) => ({ ...was, tags, builtFrom: inputs, families: [] }))
          return {
            data: landing.data,
            keep: false,
            storable,
            version: version(key),
            lifetime,
            at: now(),
            builtFrom: reads,
            inputs,
          }
        })
      }),
    reading: (key, by) =>
      Effect.sync(() => {
        const count = (readers.get(key) ?? 0) + by
        if (count > 0) readers.set(key, count)
        else {
          readers.delete(key)
          settled()
        }
      }),
  }

  const targetsOf = (names: ReadonlyArray<string>) =>
    expiryOf(
      new Set(names),
      known,
      Array.from(known, ([key, entry]) => [key, [...entry.builtFrom, ...entry.families.map(tagOf)]] as const),
    )
  const dependentsOf = (names: ReadonlyArray<string>) => targetsOf(names).keys.sort()

  const expire = (names: ReadonlyArray<string>) => {
    forget(true)
    const batch = targetsOf(names)
    const tick = MutableRef.incrementAndGet(ticks)
    const revision = `${tick}.local`
    for (const key of batch.keys.filter((key) => known.has(key))) used(key, (entry) => ({ ...entry, revision }))
    // Marked only while something loads: what began after it reads the change.
    for (const name of Bool.match(begun.size > 0 || readers.size > 0, { onTrue: () => batch.keys, onFalse: () => [] }))
      expiredAt.set(name, tick)
    return batch
  }

  const reserve: CacheShape["reserve"] = (key, known = {}) =>
    Effect.gen(function* () {
      const use = yield* singleUse(session.reading(key, 1), session.reading(key, -1), current)
      const tick = MutableRef.get(ticks)
      const base = version(key)
      const valid = (
        tags: ReadonlyArray<string> = [],
        keys: ReadonlyArray<string> = [],
        queries: ReadonlyArray<string> = [],
      ) =>
        use.active() &&
        base === version(key) &&
        !madeOldSince(
          [
            ...expiryNames(key, [...(known.tags ?? []), ...tags]),
            ...(known.keys ?? []),
            ...keys,
            ...(known.queries ?? []).map(tagOf),
            ...queries.map(tagOf),
          ],
          tick,
        )
      const observe = (
        tags: ReadonlyArray<string> = [],
        builtFrom: ReadonlyArray<string> = [],
        families: ReadonlyArray<string> = [],
      ) =>
        Effect.sync(() => {
          if (!valid(tags, builtFrom, families)) return false
          used(key, (was) => ({
            ...was,
            tags,
            builtFrom,
            families,
            revision: `${MutableRef.incrementAndGet(ticks)}.local`,
          }))
          return true
        })
      return {
        version: base,
        check: Effect.sync(() => use.available() && valid()),
        adopt: (_, options) =>
          use.once(
            Effect.map(observe(options.tags, options.builtFrom), (ok) =>
              ok ? ("Delivered" as const) : ("Rejected" as const),
            ),
            "Rejected" as const,
          ),
        revoke: (observed = {}) => use.once(observe(observed.tags, observed.keys, observed.queries), false),
      } satisfies Reservation
    })
  return { session, claim, forget, expire, dependentsOf, version, reserve, adopt: immediate(reserve) }
}
