import { Match, Option } from "effect"
import { queryNameOfKey, queryNameOfTag, tagOf } from "../query/Key"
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

/** Even a first write has a family expiry stamp, before any member or
 * reverse edge exists. Sibling writes advance a different marker. */
export const expiryNames = (key: string, tags: Iterable<string>) => {
  const names = new Set(levelsOf(key))
  // Reservations can receive a parameterized tag directly, before a query
  // declaration has expanded its groups. Leave opaque application names alone.
  for (const tag of tags) {
    names.add(tag)
    if (tag.startsWith("tag:") && tag.includes("#")) {
      for (const group of levelsOf(tag)) names.add(group)
    }
  }
  const family = queryNameOfKey(key)
  if (Option.isSome(family)) names.add(tagOf(family.value))
  return names
}

/** A member change reaches exact readers and observers of its family.
 * Only explicit family expiry targets every member. */
export const inputNames = (key: string) =>
  Option.match(queryNameOfKey(key), { onNone: () => [key], onSome: (family) => [key, tagOf(family)] })

/** Both a member change and an explicit family expiry reach family observers. */
export const affectedFamily = (name: string) =>
  inputNames(name)[1] ?? (Option.isSome(queryNameOfTag(name)) ? name : undefined)

/** Expand metadata roots through exact inputs and every observed family.
 * Build the member index only if a family is reachable during this sweep. */
export const retainEvidence = (
  roots: Set<string>,
  keys: Iterable<string>,
  inputs: (key: string) => Iterable<string>,
) => {
  let members: Map<string, string[]> | undefined
  for (const key of roots) {
    for (const input of inputs(key)) roots.add(input)
    if (Option.isNone(queryNameOfTag(key))) continue
    if (!members) {
      members = new Map()
      for (const member of keys) {
        const group = inputNames(member)[1]
        if (group === undefined) continue
        const list = members.get(group) ?? []
        list.push(member)
        members.set(group, list)
      }
    }
    for (const member of members.get(key) ?? []) roots.add(member)
  }
}

/** Replacing a key must not retire a value used to build its replacement.
 * Follow the same exact and family edges that collection preserves. */
export const closesCycle = (
  target: string,
  reads: Iterable<string>,
  keys: Iterable<string>,
  inputs: (key: string) => Iterable<string>,
) => {
  const dependencies = new Set(reads)
  retainEvidence(dependencies, keys, inputs)
  // A first publication has no member row yet, but it changes its family.
  return inputNames(target).some((name) => dependencies.has(name))
}

/** Local ticks distinguish a change to a member from invalidateAll.
 * Prefix both kinds so even an arbitrary application key stays disjoint. */
export const directTick = (name: string) => "key:" + name
export const familyTick = (query: string) => "family:" + query

type Entries = Iterable<readonly [string, { readonly tags: Iterable<string> }]>

/** A failed first fetch has no committed tags yet, but its key already
 * identifies the family that invalidateAll targets. */
export const matchingKeys = (names: ReadonlySet<string>, entries: Entries) =>
  [...entries]
    .filter(([key, entry]) => [...expiryNames(key, entry.tags)].some((name) => names.has(name)))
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
    for (const input of inputNames(key)) {
      for (const parent of parents.get(input) ?? []) affected.add(parent)
    }
  }
  return { hits, keys: [...affected] }
}
