import { HashMap, Option } from "effect"
import { expiryOf } from "../../core/cache/Coherence"
import { queryNameOfKey, tagOf } from "../../core/query/Key"
import { entryOf, noReads } from "./State"
import type { State } from "./State"

const recorded = (s: State, key: string) => Option.getOrElse(HashMap.get(s.builtFrom, key), () => noReads)

/** The complete set of inputs behind the values a live consumer is observing. */
export const retainedInputs = (s: State, retains: (key: string) => boolean) => {
  const keys = new Set([...HashMap.keys(s.builtFrom), ...HashMap.keys(s.queryFamilies)].filter(retains))
  for (const key of keys) for (const dep of recorded(s, key).keys()) keys.add(dep)
  return keys
}

/** Stored projections keep observing while cached. A one-shot answer
 * releases its observations when its last consumer leaves. */
export const observing = (s: State, key: string, active: ReadonlySet<string>) =>
  !entryOf(s, key).onceVersion || active.has(key)

export const visibleReads = (s: State, key: string, active: ReadonlySet<string>) =>
  observing(s, key, active) ? recorded(s, key) : noReads

/** A hydrated value can observe a family without disclosing the
 * private arguments of a child. Local loads replace this with exact edges. */
export const familyDependents = (s: State, names: Iterable<string>, active: ReadonlySet<string>) => {
  if (HashMap.size(s.queryFamilies) === 0) return []
  const families = new Set<string>()
  for (const key of names) {
    const name = queryNameOfKey(key)
    if (Option.isSome(name)) families.add(name.value)
  }
  return [...s.queryFamilies]
    .filter(([key, watched]) => observing(s, key, active) && watched.some((family) => families.has(family)))
    .map(([key]) => key)
}

/** Which values become unusable when these keys all receive new revisions.
 * The reverse index is local to this batch; cycles visit a key just once. */
export const dependentsOf = (s: State, names: ReadonlySet<string>, active: ReadonlySet<string>) => {
  const exact = [...s.builtFrom].map(([parent]) => [parent, visibleReads(s, parent, active).keys()] as const)
  const families = [...s.queryFamilies]
    .filter(([parent]) => observing(s, parent, active))
    .map(([parent, names]) => [parent, names.map(tagOf)] as const)
  return expiryOf(names, s.entries, [...exact, ...families]).keys
}
