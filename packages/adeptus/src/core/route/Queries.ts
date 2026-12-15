import { Cause, Effect, Match, Option, Result } from "effect"
import { identity } from "effect/Function"
import type { DataKey, RouteId } from "../Ids"
import { LoadDefect } from "../errors"
import { entryKey } from "../query/Key"
import type { AnyRouteQuery } from "../query/RouteQuery"
import type { ErasedSpec, LoadContext, QueryContext } from "./Spec"

interface Loader {
  readonly _tag: "Effect"
  readonly load: (context: LoadContext) => Effect.Effect<unknown, unknown, unknown>
}

/** Pick the route's source at declaration, before there is any request to run. */
export type Source = Loader | { readonly _tag: "Query"; readonly query: (address: QueryContext) => AnyRouteQuery }

export const sourceOf = (spec: ErasedSpec, empty: () => AnyRouteQuery): Source =>
  Option.match(Option.fromUndefinedOr(spec.load), {
    onSome: (load): Source => ({ _tag: "Effect", load }),
    onNone: (): Source => ({ _tag: "Query", query: spec.query ?? empty }),
  })

interface PreparedQuery {
  readonly _tag: "Query"
  readonly query: AnyRouteQuery
  readonly key: DataKey
}

/** One match owns its description and encoding, including a failed attempt.
 * Neither the route nor a query shared by several matches owns it. */
export type Prepared = Result.Result<Loader | PreparedQuery, LoadDefect>

export const prepare = (source: Source, address: QueryContext, routeId: RouteId): Effect.Effect<Prepared> =>
  Match.valueTags(source, {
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
