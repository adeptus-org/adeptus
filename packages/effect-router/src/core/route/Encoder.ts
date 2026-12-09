import { Effect, Option, Predicate, Schema } from "effect"
import { HrefEncoderError, InvalidRouteParams, InvalidSearch } from "../errors"
import { synchronousResult } from "../effect/synchronous"
import { addressIssues, Values } from "./Schemas"
import type { ParamsSchema, SearchSchema } from "./Schemas"
import { paramName } from "./Selection"

// A route's address from its params and its query: each param one segment of its path,
// the query encoded with its search schema.

/** The `{ search }` an address is asked with, as it comes to the implementation. */
const SearchArgument = Schema.Struct({ search: Schema.optional(Values) })

const encodeSegment = Option.liftThrowable(encodeURIComponent)

/** A param's value as one segment of a path. None for what cannot be one: nothing,
 * or a segment the browser would resolve away (`.`, `..`). */
const segmentOf = (value: unknown): Option.Option<string> =>
  Option.liftPredicate(value, Predicate.isString).pipe(
    Option.filter((text) => text !== "" && text !== "." && text !== ".."),
    Option.flatMap(encodeSegment),
  )

/** The query a route's search is, encoded with its schema. */
const queryWith = Effect.fnUntraced(function*(path: string, schema: SearchSchema, given: Values) {
  const values = yield* Schema.encodeUnknownEffect(schema, { errors: "all" })(given).pipe(
    Effect.mapError((error) => new InvalidSearch({ path, ...addressIssues(error, schema.fields) })),
  )
  return new URLSearchParams(Object.entries(values).flatMap(([key, value]) =>
    Option.toArray(Option.map(Option.fromUndefinedOr(value), (said): [string, string] => [key, said]))))
})

export const encoder = (path: string, paramsSchema: Option.Option<ParamsSchema>, searchSchema: Option.Option<SearchSchema>) => {
  /** The path with the route's params in it, each encoded as one segment. */
  const pathWith = Effect.fnUntraced(function*(schema: ParamsSchema, given: unknown) {
    const encoded = yield* Schema.encodeUnknownEffect(schema, { errors: "all" })(given ?? {}).pipe(
      Effect.mapError((error) => new InvalidRouteParams({ path, ...addressIssues(error, schema.fields) })),
    )
    const parts = yield* Effect.forEach(path.split("/"), (part) =>
      Option.match(paramName(part), {
        onNone: () => Effect.succeed(part),
        onSome: (key) => Effect.fromOption(segmentOf(encoded[key]), () => new InvalidRouteParams({ path, fields: [key] })),
      }))
    return parts.join("/")
  })
  // `(params, { search })` for a route with params, `({ search })` for one without.
  const searchArgumentAt = Option.match(paramsSchema, { onNone: () => 0, onSome: () => 1 })
  const link = Effect.fnUntraced(function*(...args: ReadonlyArray<unknown>) {
    const address = yield* Option.match(paramsSchema, {
      onNone: () => Effect.succeed(path),
      onSome: (schema) => pathWith(schema, args[0]),
    })
    const given = Option.flatMap(
      Schema.decodeUnknownOption(SearchArgument)(args[searchArgumentAt]),
      (argument) => Option.fromUndefinedOr(argument.search),
    )
    const query = yield* Option.match(Option.all({ schema: searchSchema, given }), {
      onNone: () => Effect.succeed(new URLSearchParams()),
      onSome: ({ given, schema }) => queryWith(path, schema, given),
    })
    return [address, ...Option.toArray(Option.liftPredicate(query.toString(), (text) => text !== ""))].join("?")
  })
  return {
    link,
    hrefResult: (...args: ReadonlyArray<unknown>) => synchronousResult(link(...args), (_, asynchronous) => new HrefEncoderError({ path, asynchronous })),
  }
}

