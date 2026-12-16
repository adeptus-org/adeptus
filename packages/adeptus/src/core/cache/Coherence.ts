import { Match, Option } from "effect"
import { queryNameOfKey, tagOf } from "../query/Key"
import { levelsOf } from "../query/Tag"
import { spent, type Lifetime, type ReadOptions } from "./CacheContract"
import type { Landed, Landing } from "./CachePort"
import type { Freshness } from "./Freshness"

// These rules do not depend on whether a session keeps the resulting value.
const MAX_RELOADS = 3

/** Names observed through recovery expire with the result that used them. */
export const landingTags = (options: ReadOptions, { data, recovered }: Pick<Landing, "data" | "recovered">) => {
  const tags = options.tags?.(data) ?? []
  return recovered?.length ? [...tags, ...recovered] : tags
}

const lifetimeOf = (said: Option.Option<Freshness>, staleMillis: number): Lifetime => {
  const freshFor = Option.getOrElse(
    Option.flatMapNullishOr(said, (policy) => policy.freshFor),
    () => staleMillis,
  )
  return {
    freshFor,
    usableFor: Option.getOrNull(
      Option.filter(
        Option.map(said, (policy) => freshFor + policy.staleFor),
        Number.isFinite,
      ),
    ),
  }
}

/** None asks the Store for another attempt. A private or superseded result
 * never supplies freshness, even when repeated invalidations exhaust retries.
 * Permission to retain an answer is distinct from choosing to retain it. */
export const admission = (
  { said, retries }: Pick<Landing, "said" | "retries">,
  staleMillis: number,
  obsolete: boolean,
): Option.Option<Pick<Landed, "storable" | "lifetime">> =>
  Match.value({ obsolete, retry: retries < MAX_RELOADS, private: Option.exists(said, (value) => !value.keep) }).pipe(
    Match.when({ obsolete: true, retry: true }, () => Option.none()),
    Match.when({ private: true }, () => Option.some({ storable: false, lifetime: spent })),
    Match.when({ obsolete: true }, () => Option.some({ storable: true, lifetime: spent })),
    Match.orElse(() => Option.some({ storable: true, lifetime: lifetimeOf(said, staleMillis) })),
  )

/** A key, each prefix up to a #, and its tags all name the same read. */
export const expiryNames = (key: string, tags: Iterable<string>) => new Set([...levelsOf(key), ...tags])

type Entries = Iterable<readonly [string, { readonly tags: Iterable<string> }]>

/** A failed first fetch has no committed tags yet, but its key already
 * identifies the family that invalidateAll targets. */
export const matchingKeys = (names: ReadonlySet<string>, entries: Entries) =>
  [...entries]
    .filter(
      ([key, entry]) =>
        [...expiryNames(key, entry.tags)].some((name) => names.has(name)) ||
        Option.exists(queryNameOfKey(key), (family) => names.has(tagOf(family))),
    )
    .map(([key]) => key)

/** Return direct matches to the caller; publish the full closure to readers.
 * A hydrated projection may observe a whole query family without disclosing
 * its private arguments. Index the observations for this batch only. */
export const expiryOf = (
  names: ReadonlySet<string>,
  entries: Entries,
  observations: Iterable<readonly [string, Iterable<string>]>,
) => {
  const hits = matchingKeys(names, entries)
  const parents = new Map<string, string[]>()
  for (const [parent, inputs] of observations) {
    for (const input of inputs) {
      const subscribers = parents.get(input) ?? []
      subscribers.push(parent)
      parents.set(input, subscribers)
    }
  }
  // The growing set is the work queue and the visited set, including cycles.
  const affected = new Set([...names, ...hits])
  for (const key of affected) {
    const family = Option.map(queryNameOfKey(key), tagOf)
    for (const input of [key, ...Option.toArray(family)]) {
      for (const parent of parents.get(input) ?? []) affected.add(parent)
    }
  }
  return { hits, keys: [...affected] }
}
