import { Effect, Match as Matching, Option } from "effect"
import { isRouteQuery } from "../query/RouteQuery"
import type { AnyRouteQuery } from "../query/RouteQuery"
import type { Queries } from "./Queries"
import type { ErasedSpec, LoadContext } from "./Spec"

// How a route loads its data: its own Effect, or a query's fetcher, handed what a
// loader is. The router reads a query through the store under the entry's key, with
// the query's timing.

export const make = (spec: Pick<ErasedSpec, "load">, queries: Pick<Queries, "queryAt" | "encodedKey">) => {
  const fetching = (query: AnyRouteQuery, context: LoadContext) =>
    Effect.gen(function*() {
      // Arguments that name no entry (a check the types could not make) are a bug of
      // the route's: a defect, never a read of another entry.
      yield* Effect.orDie(queries.encodedKey(query))
      return yield* query.fetch({
        signal: context.signal,
        cache: context.cache ?? "default",
        respond: context.respond ?? (() => undefined),
      })
    })

  /** What a `load` said, run: its query fetched, or its own Effect. */
  const run = (source: ReturnType<ErasedSpec["load"]>, context: LoadContext): Effect.Effect<unknown, unknown, unknown> =>
    Matching.value(source).pipe(
      Matching.when(isRouteQuery, (query) => fetching(query, context)),
      Matching.orElse((effect) => effect),
    )

  /** The router's loader: the query the address was found to read, or the route's `load`. */
  const loader = (context: LoadContext): Effect.Effect<unknown, unknown, unknown> =>
    run(Option.getOrElse(queries.queryAt(context.params, context.url, context.search), () => spec.load(context)), context)

  /** The descriptor's own `load`: a query's is its `get`, what reads the cache,
   * fetching when it must. */
  const load = (context: LoadContext): Effect.Effect<unknown, unknown, unknown> => Effect.suspend(() => run(spec.load(context), context))

  return { loader, load }
}
