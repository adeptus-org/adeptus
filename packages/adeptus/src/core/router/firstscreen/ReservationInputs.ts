import { Match, Option } from "effect"
import { queryNameOfKey } from "../../query/Key"
import { tagOf } from "../../query/Key"
import type { Received } from "./Arrival"

/** Inputs arrive in stages. An earlier invalidation still counts when a
 * resource binds its tags or a server frame reveals an observed dependency. */
export const make = (key: string, query: string) => {
  const names = new Set([key, tagOf(query)])
  const expired = new Set<string>()
  const observedQueries = new Set<string>()
  const affectsInput = (name: string) =>
    observedQueries.size > 0 && Option.exists(queryNameOfKey(name), (query) => observedQueries.has(query))

  const expire = (keys: ReadonlyArray<string>) => {
    for (const name of keys) expired.add(name)
    return keys.some((name) => names.has(name) || affectsInput(name))
  }
  const observe = (more: ReadonlyArray<string>) => {
    for (const name of more) names.add(name)
    return more.some((name) => expired.has(name))
  }
  const invalidated = ({ entry }: Received) =>
    observe(entry.builtFrom ?? []) ||
    Match.value(entry.result).pipe(
      Match.tag("Once", ({ observes }) => {
        const { keys = [], queries = [] } = observes ?? {}
        for (const query of queries) observedQueries.add(query)
        return observe([...keys, ...queries.map(tagOf)]) || Array.from(expired).some(affectsInput)
      }),
      Match.orElse(() => false),
    )
  return { expire, observe, invalidated }
}
