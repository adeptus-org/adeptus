import { Array as Arr, Effect, Match as Matching, Option, Result, Schema, SchemaAST, Tuple } from "effect"
import { InvalidRouteParams, InvalidSearch } from "../errors"
import { addressIssues } from "./Schemas"
import type { SearchSchema, Values } from "./Schemas"
import type { AnyRoute, MountedRoute } from "./Shapes"
import type { LayoutMatch, TreeMatch } from "./TreeTypes"
import { prepare, type Prepared } from "./Queries"
import { chainOf, paramName, segments, type Selected } from "./Selection"

// Which route an address leads to, and its params and query decoded with the route's
// schemas: what the router loads, or why it does not decode.

const decodeSegment = Option.liftThrowable(decodeURIComponent)

/** A route an address leads to: with its address decoded, or with why it does not
 * decode. Told apart by `_tag`, as every kind of thing here is. */
export type Match<A extends DecodedAddress = DecodedMatch> = A | InvalidMatch

/** Matching a tree or dispatching a server action runs only address codecs. */
export interface DecodedAddress {
  readonly _tag: "Decoded"
  readonly route: MountedRoute
  readonly params: Values
  readonly search: Values
}

/** Only a router read resolves a query and prepares the key of its entry. */
export interface DecodedMatch extends DecodedAddress {
  readonly prepared: Prepared
}

/** A match whose address does not decode: nothing of it is known but why. */
export interface InvalidMatch {
  readonly _tag: "Invalid"
  readonly route: MountedRoute
  readonly params: {}
  readonly search: {}
  readonly error: InvalidRouteParams | InvalidSearch
}

export const isDecoded = <A extends DecodedAddress>(match: Match<A>): match is A => match._tag === "Decoded"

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

/** Encoding drops undefined values. Restore them for required keys whose wire
 * type includes undefined. Optional keys stay absent so their defaults run. */
const rawSearch = (url: URL, schema: SearchSchema) => {
  const raw = bare<string | undefined>([...url.searchParams].reverse())
  for (const [name, field] of Object.entries(schema.fields)) {
    if (Object.hasOwn(raw, name)) continue
    const wire = SchemaAST.toEncoded(field.ast)
    if (!SchemaAST.isOptional(wire) &&
      (SchemaAST.isUndefined(wire) || (SchemaAST.isUnion(wire) && wire.types.some(SchemaAST.isUndefined)))) {
      raw[name] = undefined
    }
  }
  return raw
}

/** Decodes a route's params and its query with its schemas, which may be
 * asynchronous: the router waits for them before the loader runs. Neither needs
 * services. The first that does not decode is what the match says is invalid.
 * Nothing of the route but its schemas runs: no load is described, no key made. */
const decodeAddress = (selected: Selected, actual: ReadonlyArray<string>, url: URL): Effect.Effect<Match<DecodedAddress>> => {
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
      Schema.decodeUnknownEffect(schema, { errors: "all" })(rawSearch(url, schema)),
      (error) => new InvalidSearch({ path: route.path, ...addressIssues(error, schema.fields) }),
    ),
  })
  return Effect.all({ params, search }).pipe(
    Effect.match({
      onSuccess: ({ params, search }): DecodedAddress => ({ _tag: "Decoded", route, params, search }),
      onFailure: (error): InvalidMatch => ({ _tag: "Invalid", route, params: {}, search: {}, error }),
    }),
  )
}

/** The same, for the router: a decoded address also has its data's key made, with
 * its query's codecs, before anything loads. */
const decodeAt = (selected: Selected, actual: ReadonlyArray<string>, url: URL): Effect.Effect<Match> =>
  Effect.flatMap(decodeAddress(selected, actual, url), (matched): Effect.Effect<Match> =>
    Matching.valueTags(matched, {
      Invalid: Effect.succeed,
      Decoded: (address) => {
        const { route, params, search } = address
        return Effect.map(prepare(route.source, { params, search, url }, route.id), (prepared) => ({ ...address, prepared }))
      },
    }))

type Decode<A extends DecodedAddress> = (selected: Selected, actual: ReadonlyArray<string>, url: URL) => Effect.Effect<Match<A>>

export type Chain<A extends DecodedAddress = DecodedMatch> = { readonly layouts: ReadonlyArray<A>; readonly page: Match<A> }

/** The page an address leads to, with its params decoded. */
export const match = (routes: ReadonlyArray<MountedRoute>, url: URL): Effect.Effect<Option.Option<Match>> =>
  Effect.map(matchChain(routes, url), Option.map((chain) => chain.page))

/** The page and the layouts around it, each with its own params decoded by `decode`.
 * A layout whose params do not decode is left out: its page says why. */
const chainWith = <A extends DecodedAddress>(decode: Decode<A>) => (routes: ReadonlyArray<MountedRoute>, url: URL): Effect.Effect<Option.Option<Chain<A>>> => {
  const actual = segments(url.pathname)
  return Option.match(chainOf(routes, actual), {
    onNone: () => Effect.succeedNone,
    onSome: (selection) =>
      // A layout whose params do not decode stops the chain there: it is the page that
      // says why, under the layouts above it, and nothing below it loads.
      Effect.reduce(selection.layouts, (): ReadonlyArray<A> => [], (layouts, layout) =>
        Effect.flatMap(decode(layout, actual, url), (decoded) =>
          Option.match(Option.liftPredicate(decoded, isDecoded), {
            onSome: (valid) => Effect.succeed([...layouts, valid]),
            onNone: () => Effect.fail<Chain<A>>({ layouts, page: decoded }),
          }))).pipe(
        Effect.flatMap((layouts) => Effect.map(decode(selection.page, actual, url), (page): Chain<A> => ({ layouts, page }))),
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
const routeAt = ({ route, params, search }: DecodedAddress): LayoutMatch<AnyRoute> => ({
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
