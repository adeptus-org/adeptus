import { Effect, Option, Predicate, Schema } from "effect"
import { HrefEncoderError, InvalidRouteParams, InvalidSearch } from "../errors"
import { synchronousResult } from "../effect/synchronous"
import { addressIssues, Values } from "./Schemas"
import type { ParamsSchema, SearchSchema } from "./Schemas"
import { paramName } from "./Selection"

// A route's address from its params and its query: each param one segment of its path,
// the query encoded with its search schema.

/** The `{ search }` an address is asked with, as it comes to the implementation. */
const SearchArgument = /*#__PURE__*/ Schema.Struct({ search: /*#__PURE__*/ Schema.optional(Values) })

const encodeSegment = /*#__PURE__*/ Option.liftThrowable(encodeURIComponent)

/** A param's value as one segment of a path. None for what cannot be one: nothing,
 * or a segment the browser would resolve away (`.`, `..`). */
const segmentOf = (value: unknown): Option.Option<string> =>
  Option.liftPredicate(value, Predicate.isString).pipe(
    Option.filter((text) => text !== "" && text !== "." && text !== ".."),
    Option.flatMap(encodeSegment),
  )

export const encoder = (
  path: string,
  paramsSchema: Option.Option<ParamsSchema>,
  search: ReadonlyArray<SearchSchema>,
  inherited?: URLSearchParams,
) => {
  // Preserve each level's checks and transforms. Shared fields appear only once.
  const encoders = search.map((schema) => ({
    schema,
    encode: Schema.encodeUnknownEffect(schema, { errors: "all" }),
  }))
  /** The path with the route's params in it, each encoded as one segment. */
  const pathWith = Effect.fnUntraced(function* (schema: ParamsSchema, given: unknown) {
    const encoded = yield* Schema.encodeUnknownEffect(schema, { errors: "all" })(given ?? {}).pipe(
      Effect.mapError((error) => new InvalidRouteParams({ path, ...addressIssues(error, schema.fields) })),
    )
    const parts = yield* Effect.forEach(path.split("/"), (part) =>
      Option.match(paramName(part), {
        onNone: () => Effect.succeed(part),
        onSome: (key) =>
          Effect.fromOption(segmentOf(encoded[key]), () => new InvalidRouteParams({ path, fields: [key] })),
      }),
    )
    return parts.join("/")
  })
  // `(params, { search })` for a route with params, `({ search })` for one without.
  const searchArgumentAt = Option.match(paramsSchema, {
    onNone: () => 0,
    onSome: (schema) => (Object.keys(schema.fields).length ? 1 : 0),
  })
  const link = Effect.fnUntraced(function* (...args: ReadonlyArray<unknown>) {
    const address = yield* Option.match(paramsSchema, {
      onNone: () => Effect.succeed(path),
      onSome: (schema) => pathWith(schema, args[0]),
    })
    const given = Option.flatMap(Schema.decodeUnknownOption(SearchArgument)(args[searchArgumentAt]), (argument) =>
      Option.fromUndefinedOr(argument.search),
    )
    const query = new URLSearchParams(inherited)
    for (const { schema, encode } of encoders) {
      const values = yield* encode(Option.getOrElse(given, () => ({}))).pipe(
        Effect.mapError((error) => new InvalidSearch({ path, ...addressIssues(error, schema.fields) })),
      )
      for (const [name, value] of Object.entries(values)) {
        if (value === undefined) continue
        if (Predicate.isString(value)) {
          query.set(name, value)
          continue
        }
        // A list repeats its name once for each value, in order.
        query.delete(name)
        for (const one of value) query.append(name, one)
      }
    }
    return [address, ...Option.toArray(Option.liftPredicate(query.toString(), (text) => text !== ""))].join("?")
  })
  return {
    link,
    hrefResult: (...args: ReadonlyArray<unknown>) =>
      synchronousResult(link(...args), (_, asynchronous) => new HrefEncoderError({ path, asynchronous })),
  }
}
