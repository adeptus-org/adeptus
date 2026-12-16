import { Boolean as Bool, Effect, MutableRef, Option } from "effect"
import { constFalse } from "effect/Function"
import type { CacheSession, CacheShape, Landed } from "./CachePort"
import { cacheOwner, contractMismatch } from "./CacheKey"
import { Lookup } from "./CacheLookup"
import { tagOf } from "../query/Key"
import type { ReadOptions, VersionToken } from "./CacheContract"
import { admission, expiryNames, expiryOf } from "./Coherence"

/** How long what it knows of a key nobody retains is kept after it was last used. */
export const IDLE_MILLIS = 5 * 60 * 1_000

/** What it knows of a key while somebody uses it: the contract its readers share, and
 * what its last answer answers to (its tags) and was built from. */
interface Known {
  readonly identity: symbol
  readonly revision: VersionToken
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
  // A revision marks validity, not retention. Unlike the short-lived ticks
  // used by commit, it survives the last producer for the life of the key.
  const version = (key: string) => known.get(key)?.revision ?? ""

  const knownOf = (key: string): Known =>
    Option.getOrElse(Option.fromUndefinedOr(known.get(key)), (): Known => ({
      identity: Symbol(),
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
  const settled = (key: string) => {
    const attempt = begun.get(key)
    if (attempt !== undefined && !attempt.producing()) begun.delete(key)
    if (begun.size === 0) expiredAt.clear()
  }

  /** Keep the whole dependency chain of every live root, even when only its
   * outermost value is on screen. Iterating the growing set also handles cycles. */
  const forget = (idleOnly: boolean) => {
    for (const key of begun.keys()) settled(key)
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
    checkpoint: (key, tags) =>
      Effect.sync(() => {
        // Forgetting an unretained key also retires every observation of it,
        // even if its next registration has the same initial revision.
        used(key, (was) => (tags.length ? { ...was, tags } : was))
        const before = knownOf(key)
        return (read) =>
          Effect.sync(() => {
            const entry = known.get(key)
            return entry?.identity === before.identity && entry.revision === (read?.version ?? before.revision)
          })
      }),
    lookup: (key, options) => Effect.as(checkReader(key, options), Lookup.Network()),
    begin: (key, producing) =>
      Effect.sync(() => {
        const tick = MutableRef.incrementAndGet(ticks)
        begun.set(key, { tick, producing })
        return tick
      }),
    joinable: (key) => !madeOldSince([key], begun.get(key)?.tick ?? Number.POSITIVE_INFINITY),
    commit: (key: string, options: ReadOptions, landing) =>
      Effect.sync(() => {
        const tags = options.tags?.(landing.data) ?? []
        const reads = [...landing.reads.keys()]
        // A parent may already have sampled an input when its first load is invalidated.
        const inputs = landing.inputs ?? reads
        // Made old while it loaded: loaded again (a few times at most), not landed.
        const obsolete = madeOldSince([...expiryNames(key, tags), ...inputs], landing.from)
        return Option.map(admission(landing, options.staleMillis, obsolete), ({ storable, lifetime }): Landed => {
          const attempt = begun.get(key)
          if (attempt !== undefined && attempt.tick === landing.from) begun.delete(key)
          settled(key)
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
          settled(key)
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
    for (const name of Bool.match(begun.size > 0, { onTrue: () => batch.keys, onFalse: () => [] }))
      expiredAt.set(name, tick)
    return batch
  }

  /** Test and record the shipment's observations atomically, even though
   * this session will not retain the shipped data. */
  const observe = (key: string, expected: string | undefined, inputs: Pick<Known, "tags" | "builtFrom" | "families">) =>
    Effect.sync(() =>
      Bool.match(expected === undefined || expected === version(key), {
        onTrue: () => {
          used(key, (was) => ({ ...was, ...inputs }))
          return true
        },
        onFalse: constFalse,
      }),
    )

  const hydrated: Pick<CacheShape, "adopt" | "revoke"> = {
    adopt: (key, _data, options) =>
      Effect.as(
        observe(key, options.ifVersion, { tags: options.tags ?? [], builtFrom: options.builtFrom ?? [], families: [] }),
        false,
      ),
    revoke: (key, expected, observed = {}) =>
      observe(key, expected, {
        tags: observed.tags ?? [],
        builtFrom: observed.keys ?? [],
        families: observed.queries ?? [],
      }),
  }
  return { session, claim, forget, expire, dependentsOf, version, ...hydrated }
}
