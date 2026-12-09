import { Array as Arr, Cause, Effect, Match as Matching, Option, Predicate, Result, Schema, Tuple } from "effect"
import type { ParamsSchema, SearchSchema } from "./Schemas"
import type { AnyRoute, MountedRoute } from "./Shapes"
import type { LayoutMatch, TreeMatch } from "./Tree"
import { HrefEncoderError, InvalidRouteParams, InvalidSearch, LoadDefect, validationIssues } from "../errors"
import { synchronousResult } from "../synchronous"
import { chainOf, paramName, segments, type Selected } from "./Selection"

/** Values by name: what params and a query decode to before a route types them. */
export const Values = Schema.Record(Schema.String, Schema.Unknown)
export type Values = typeof Values.Type

/** The `{ search }` an address is asked with, as it comes to the implementation. */
const SearchArgument = Schema.Struct({ search: Schema.optional(Values) })

const decodeSegment = Option.liftThrowable(decodeURIComponent)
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

/** A route an address leads to: with its address decoded, or with why it does not
 * decode. Told apart by `_tag`, as every kind of thing here is. */
export type Match = DecodedMatch | InvalidMatch

/** A match whose address decoded: what loads. */
export interface DecodedMatch {
  readonly _tag: "Decoded"
  readonly route: MountedRoute
  readonly params: Values
  readonly search: Values
  /** The address decoded, but its loader's query arguments name no cache entry. */
  readonly keyError?: LoadDefect
}

/** A match whose address does not decode: nothing of it is known but why. */
export interface InvalidMatch {
  readonly _tag: "Invalid"
  readonly route: MountedRoute
  readonly params: {}
  readonly search: {}
  readonly error: InvalidRouteParams | InvalidSearch
}

export const isDecoded = (match: Match): match is DecodedMatch => match._tag === "Decoded"

/** A record with no prototype: a key the address gives (`constructor`, say) is only
 * ever one of its own. */
const bare = <A>(entries: Iterable<readonly [string, A]>): Record<string, A> =>
  Object.assign(Object.create(null), Object.fromEntries(entries))

/** The address's raw segments for a route's params. Fails with the names of those
 * that cannot be decoded, or are empty: no schema can say anything of them. */
const rawParams = ({ parts }: Selected, actual: ReadonlyArray<string>): Result.Result<Record<string, string>, ReadonlyArray<string>> => {
  const named = parts.flatMap((part, i) =>
    Option.toArray(Option.map(paramName(part), (key) =>
      // A segment that is not valid percent-encoding is none: decodeURIComponent throws.
      Tuple.make(key, Option.filter(decodeSegment(actual[i] ?? ""), (text) => text !== "")))))
  const malformed = named.filter(([, value]) => Option.isNone(value)).map(([key]) => key)
  const raw = bare(named.flatMap(([key, value]) => Option.toArray(Option.map(value, (text) => Tuple.make(key, text)))))
  return Arr.match(malformed, { onEmpty: () => Result.succeed(raw), onNonEmpty: (names) => Result.fail(names) })
}

/** The fields a schema's failure names, or all of them when it names none. */
const addressIssues = (error: Schema.SchemaError, fields: Readonly<Record<string, unknown>>) => {
  const issues = validationIssues(error.issue)
  const keys = [...new Set(issues.map((item) => item.path[0]).filter(Predicate.isString))]
  return { fields: Arr.match(keys, { onEmpty: () => Object.keys(fields), onNonEmpty: (named) => named }), issues }
}

/** The query as a search schema reads it: the first value of each name. */
const rawSearch = (url: URL) => bare([...url.searchParams].reverse())

/** Decodes a route's params and its query with its schemas, which may be
 * asynchronous: the router waits for them before the loader runs. Neither needs
 * services. The first that does not decode is what the match says is invalid.
 * Nothing of the route but its schemas runs: no load is described, no key made. */
const decodeAddress = (selected: Selected, actual: ReadonlyArray<string>, url: URL): Effect.Effect<Match> => {
  const { route } = selected
  const params = Result.match(rawParams(selected, actual), {
    onFailure: (malformed) => Effect.fail(new InvalidRouteParams({ path: route.path, fields: malformed })),
    onSuccess: (raw) => Option.match(Option.fromNullishOr(route.params), {
      onNone: () => Effect.succeed<Values>(raw),
      onSome: (schema) => Effect.mapError(
        Schema.decodeUnknownEffect(schema, { errors: "all" })(raw),
        (error) => new InvalidRouteParams({ path: route.path, ...addressIssues(error, schema.fields) }),
      ),
    }),
  })
  const search = Option.match(Option.fromNullishOr(route.search), {
    onNone: () => Effect.succeed<Values>({}),
    onSome: (schema) => Effect.mapError(
      Schema.decodeUnknownEffect(schema, { errors: "all" })(rawSearch(url)),
      (error) => new InvalidSearch({ path: route.path, ...addressIssues(error, schema.fields) }),
    ),
  })
  return Effect.all({ params, search }).pipe(
    Effect.match({
      onSuccess: ({ params, search }): Match => ({ _tag: "Decoded", route, params, search }),
      onFailure: (error): Match => ({ _tag: "Invalid", route, params: {}, search: {}, error }),
    }),
  )
}

/** The same, for the router: a decoded address also has its data's key made, with
 * its query's codecs, before anything loads. */
const decodeAt = (selected: Selected, actual: ReadonlyArray<string>, url: URL): Effect.Effect<Match> =>
  Effect.flatMap(decodeAddress(selected, actual, url), (matched): Effect.Effect<Match> => {
    if (!isDecoded(matched)) return Effect.succeed(matched)
    return Effect.map(matched.route.prepareKey(matched.params, url, matched.search), (issue) =>
      Option.match(issue, {
        onNone: () => matched,
        onSome: (error) => ({ ...matched, keyError: new LoadDefect({ routeId: matched.route.id, cause: Cause.die(error) }) }),
      }))
  })

type Decode = (selected: Selected, actual: ReadonlyArray<string>, url: URL) => Effect.Effect<Match>

export type Chain = { readonly layouts: ReadonlyArray<DecodedMatch>; readonly page: Match }

/** The page an address leads to, with its params decoded. */
export const match = (routes: ReadonlyArray<MountedRoute>, url: URL): Effect.Effect<Option.Option<Match>> =>
  Effect.map(matchChain(routes, url), Option.map((chain) => chain.page))

/** The page and the layouts around it, each with its own params decoded by `decode`.
 * A layout whose params do not decode is left out: its page says why. */
const chainWith = (decode: Decode) => (routes: ReadonlyArray<MountedRoute>, url: URL): Effect.Effect<Option.Option<Chain>> => {
  const actual = segments(url.pathname)
  return Option.match(chainOf(routes, actual), {
    onNone: () => Effect.succeedNone,
    onSome: (selection) =>
      // A layout whose params do not decode stops the chain there: it is the page that
      // says why, under the layouts above it, and nothing below it loads.
      Effect.reduce(selection.layouts, (): ReadonlyArray<DecodedMatch> => [], (layouts, layout) =>
        Effect.flatMap(decode(layout, actual, url), (decoded) =>
          Option.match(Option.liftPredicate(decoded, isDecoded), {
            onSome: (valid) => Effect.succeed([...layouts, valid]),
            onNone: () => Effect.fail<Chain>({ layouts, page: decoded }),
          }))).pipe(
        Effect.flatMap((layouts) => Effect.map(decode(selection.page, actual, url), (page): Chain => ({ layouts, page }))),
        Effect.catch((stopped) => Effect.succeed(stopped)),
        Effect.asSome,
      ),
  })
}

/** The router's chain: each decoded route has its data's key made. */
export const matchChain = chainWith(decodeAt)

/** The address's chain alone: nothing but the schemas runs. */
export const addressChain = chainWith(decodeAddress)

/** A route of the chain, typed by itself, its address decoded. */
const routeAt = ({ route, params, search }: DecodedMatch): LayoutMatch<AnyRoute> => ({
  routeId: route.id,
  route: route.descriptor,
  params,
  search,
})

/** Where an address leads in a tree, told by `tree.match`. */
export const addressOf = (url: URL, routes: ReadonlyArray<MountedRoute>): Effect.Effect<TreeMatch<AnyRoute, AnyRoute>> =>
  Effect.map(addressChain(routes, url), (chain) =>
    Option.match(chain, {
      onNone: (): TreeMatch<AnyRoute, AnyRoute> => ({ _tag: "NotFound" }),
      onSome: ({ layouts, page }) =>
        Matching.valueTags(page, {
          Decoded: (decoded): TreeMatch<AnyRoute, AnyRoute> => ({ _tag: "Matched", ...routeAt(decoded), layouts: layouts.map(routeAt) }),
          Invalid: ({ route, error }): TreeMatch<AnyRoute, AnyRoute> => ({
            _tag: "Invalid",
            routeId: route.id,
            route: route.descriptor,
            layouts: layouts.map(routeAt),
            error,
          }),
        }),
    }))
