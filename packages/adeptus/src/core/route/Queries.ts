import { Cause, Effect, Match, Option, Result } from "effect"
import { identity } from "effect/Function"
import type { DataKey, RouteId } from "../Ids"
import { LoadDefect } from "../errors"
import { entryKey } from "../query/Key"
import type { AnyRouteQuery } from "../query/RouteQuery"
import type { Options as LoaderOptions } from "./Loader"
import type { QueryContext } from "./Spec"

interface Loader {
  readonly _tag: "Effect"
  readonly loader: LoaderOptions
}

interface Empty {
  readonly _tag: "Empty"
}

/** Pick the route's source at declaration, before there is any request to run. */
export type Source =
  | Empty
  | Loader
  | { readonly _tag: "Query"; readonly query: (address: QueryContext) => AnyRouteQuery }

export const sourceOf = (
  loader: LoaderOptions | undefined,
  query: ((address: QueryContext) => AnyRouteQuery) | undefined,
): Source =>
  Option.match(Option.fromUndefinedOr(loader), {
    onSome: (loader): Source => ({ _tag: "Effect", loader }),
    onNone: () =>
      Option.match(Option.fromUndefinedOr(query), {
        onNone: (): Source => ({ _tag: "Empty" }),
        onSome: (query): Source => ({ _tag: "Query", query }),
      }),
  })

interface PreparedQuery {
  readonly _tag: "Query"
  readonly query: AnyRouteQuery
  readonly key: DataKey
}

/** One match owns its description and encoding, including a failed attempt.
 * Neither the route nor a query shared by several matches owns it. */
export type Prepared = Result.Result<Empty | Loader | PreparedQuery, LoadDefect>

export const prepare = (source: Source, address: QueryContext, routeId: RouteId): Effect.Effect<Prepared> =>
  Match.valueTags(source, {
    Empty: (empty) => Effect.succeed(Result.succeed(empty)),
    Effect: (loader) => Effect.succeed(Result.succeed(loader)),
    Query: ({ query }) =>
      Effect.try({ try: () => query(address), catch: identity }).pipe(
        Effect.flatMap((asked) =>
          Effect.map(entryKey(asked.source.definition, asked.args), (key): PreparedQuery => ({
            _tag: "Query",
            query: asked,
            key,
          })),
        ),
        Effect.mapError((error) => new LoadDefect({ routeId, cause: Cause.die(error) })),
        Effect.result,
      ),
  })

export const bindingOf = (prepared: Prepared) =>
  Option.filter(Result.getSuccess(prepared), (source) => source._tag === "Query")
