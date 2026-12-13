import { Effect, Option, Result } from "effect"
import type { DataKey } from "../Ids"
import type { InvalidQueryArgs } from "../errors"
import * as Query from "../query/Query"
import { isRouteQuery } from "../query/RouteQuery"
import type { AnyRouteQuery } from "../query/RouteQuery"
import type { Values } from "./Schemas"
import type { ErasedSpec } from "./Spec"

// Which query's entry an address of a route reads, for a route whose data is a query's:
// asked of its `load`, which only says it, before any load. Asked once per address (its
// decoded params, which a navigation keeps). An Effect it returns instead is let go
// unrun: it runs only to load.

export const make = (spec: Pick<ErasedSpec, "load">) => {
  const never = new AbortController().signal
  /** The query an address reads, asked anew. */
  const describe = (params: Values, url: URL, search: Values): Option.Option<AnyRouteQuery> =>
    Option.filter(Option.liftThrowable(spec.load)({ params, search, url, signal: never }), isRouteQuery)

  const asked = new WeakMap<object, Map<string, Option.Option<AnyRouteQuery>>>()
  /** The query an address reads, asked once for its params and address. */
  const queryAt = (params: Values, url: URL, search: Values = {}): Option.Option<AnyRouteQuery> => {
    const byHref = asked.get(params) ?? new Map<string, Option.Option<AnyRouteQuery>>()
    asked.set(params, byHref)
    return Option.getOrElse(Option.fromUndefinedOr(byHref.get(url.href)), () => {
      // A description that throws as it is built says nothing here: run, it is a defect.
      const found = describe(params, url, search)
      byHref.set(url.href, found)
      return found
    })
  }

  // A match owns its descriptor and encoded key, including effectful argument codecs.
  // Invalid arguments remember their failure too: no subsequent cache lookup can
  // turn the address's display name into a query entry.
  const resolved = new WeakMap<AnyRouteQuery, Result.Result<DataKey, InvalidQueryArgs>>()
  /** The entry's key as it was prepared, if it was. */
  const prepared = (query: AnyRouteQuery): Option.Option<Result.Result<DataKey, InvalidQueryArgs>> =>
    Option.fromUndefinedOr(resolved.get(query))
  /** The entry's key: as it was prepared, or encoded now. */
  const encodedKey = (query: AnyRouteQuery): Effect.Effect<DataKey, InvalidQueryArgs> =>
    Option.match(prepared(query), {
      onNone: () => Query.entryKey(query.source.definition, query.args),
      onSome: Effect.fromResult,
    })
  /** Encodes the key of the entry an address reads, before it is read; says why its
   * arguments name none, if they do not. */
  const prepareKey = (params: Values, url: URL, search: Values): Effect.Effect<Option.Option<InvalidQueryArgs>> =>
    Option.match(queryAt(params, url, search), {
      onNone: () => Effect.succeedNone,
      onSome: (query) =>
        Effect.map(Effect.result(encodedKey(query)), (key) => {
          resolved.set(query, key)
          return Result.getFailure(key)
        }),
    })
  /** The query an address reads, unless its arguments were found to name no entry. */
  const queryOf = (params: Values, url: URL, search: Values): Option.Option<AnyRouteQuery> =>
    Option.filter(queryAt(params, url, search), (query) => Option.match(prepared(query), { onNone: () => true, onSome: Result.isSuccess }))

  return { describe, queryAt, prepared, encodedKey, prepareKey, queryOf }
}

export type Queries = ReturnType<typeof make>
