import { HashMap, Option } from "effect"
import { expiryOf } from "../../core/cache/Coherence"
import { entryOf, noReads } from "./State"
import type { State } from "./State"

const recorded = (s: State, key: string) => Option.getOrElse(HashMap.get(s.builtFrom, key), () => noReads)

/** The complete set of inputs behind the values a live consumer is observing. */
export const retainedInputs = (s: State, retains: (key: string) => boolean) => {
  const keys = new Set([...HashMap.keys(s.builtFrom)].filter(retains))
  for (const key of keys) for (const dep of recorded(s, key).keys()) keys.add(dep)
  return keys
}

/** Stored projections keep observing while cached. A one-shot answer
 * releases its observations when its last consumer leaves. */
export const observing = (s: State, key: string, active: ReadonlySet<string>) =>
  !entryOf(s, key).onceVersion || active.has(key)

export const visibleReads = (s: State, key: string, active: ReadonlySet<string>) =>
  observing(s, key, active) ? recorded(s, key) : noReads

/** Which values become unusable when these keys all receive new revisions.
 * The reverse index is local to this batch; cycles visit a key just once. */
export const dependentsOf = (s: State, names: ReadonlySet<string>, active: ReadonlySet<string>) => {
  const edges = [...s.builtFrom].map(([parent]) => [parent, visibleReads(s, parent, active).keys()] as const)
  return expiryOf(names, s.entries, edges).keys
}
