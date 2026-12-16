import { Array as Arr, Effect, Filter, Option, type Fiber } from "effect"
import { isRouteQuery, readsOnServer, type AnyRouteQuery } from "../../query/RouteQuery"
import { holdsRedacted } from "../../redacted"
import type { CacheRead } from "../../store/Store"
import type { Found, LoadErrorData } from "../screen/State"
import type { ResourceRead, ResourceReads } from "./ResourceReads"

export interface Named {
  readonly name: string
  readonly read: ResourceRead
  /** The work started for this declaration, handed only to its own binding. */
  readonly started?: Fiber.Fiber<CacheRead, LoadErrorData>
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
 * codec or claiming a key on the server. A level prepares only the resources it can deliver. */
export const prepareResources = (client: boolean, prepare: ResourceReads["retainedRead"]) =>
  Effect.fnUntraced(function* (
    found: Found,
    url: URL,
    data: unknown,
    keys: Set<string>,
    start?: (target: Named) => Effect.Effect<Named>,
  ): Effect.fn.Return<ResourcePlan> {
    const entries = Object.entries(found.route.resourcesOf({ data, params: found.params, search: found.search }))
    const [eligible, pending] = Arr.partition(
      entries,
      Filter.fromPredicate(([, query]) => client || !isRouteQuery(query) || serverEligible(query)),
    )
    const reads = yield* Effect.forEach(
      eligible,
      Effect.fnUntraced(function* ([name, query]) {
        const read = yield* prepare(found, url, name, query, keys)
        if (start) return yield* start({ name, read })
        return { name, read }
      }),
      { concurrency: "unbounded" },
    )
    return { data, reads, pending }
  })

/** An optimistic overlay can replace the data between reading and drawing. */
export const preparedFor = (plans: ReadonlyMap<Found, ResourcePlan>, found: Found, data: unknown) =>
  Option.filter(Option.fromUndefinedOr(plans.get(found)), (plan) => Object.is(plan.data, data))
