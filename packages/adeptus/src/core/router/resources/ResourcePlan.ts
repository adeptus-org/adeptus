import { Array as Arr, Effect, Filter, Option } from "effect"
import { isRouteQuery, readsOnServer, type AnyRouteQuery } from "../../query/RouteQuery"
import { holdsRedacted } from "../../redacted"
import type { Found } from "../screen/State"
import type { ResourceRead, ResourceReads } from "./ResourceReads"

interface Named {
  readonly name: string
  readonly read: ResourceRead
}

/** The prepared declarations of a single level, for this navigation only. */
export interface ResourcePlan {
  readonly data: unknown
  readonly reads: ReadonlyArray<Named>
  readonly pending: ReadonlyArray<readonly [string, AnyRouteQuery]>
}

const serverEligible = (query: AnyRouteQuery) => {
  const { args, success, error } = query.source.definition
  return readsOnServer(query) && ![args, success, error].some(holdsRedacted)
}

/** Deferred browser resources get a loading state without running their argument
 * codec or claiming a key on the server. Start each eligible read as it is prepared. */
export const prepareResources = (client: boolean, prepare: ResourceReads["retainedRead"]) =>
  Effect.fnUntraced(function* (
    found: Found,
    url: URL,
    data: unknown,
    keys: Set<string>,
  ): Effect.fn.Return<ResourcePlan> {
    const entries = Object.entries(found.route.resourcesOf({ data, params: found.params, search: found.search }))
    const [eligible, pending] = Arr.partition(
      entries,
      Filter.fromPredicate(([, query]) => client || !isRouteQuery(query) || serverEligible(query)),
    )
    const reads = yield* Effect.forEach(eligible, ([name, query]) =>
      Effect.map(prepare(found, url, name, query, keys), (read) => ({ name, read })),
    )
    return { data, reads, pending }
  })

/** An optimistic overlay can replace the data between reading and drawing. */
export const preparedFor = (plans: ReadonlyMap<Found, ResourcePlan>, found: Found, data: unknown) =>
  Option.filter(Option.fromUndefinedOr(plans.get(found)), (plan) => Object.is(plan.data, data))
