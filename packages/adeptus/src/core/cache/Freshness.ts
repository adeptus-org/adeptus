/**
 * How long a response may be used, as its server said in `Cache-Control` and `Age`:
 * what a route or query with `freshness: "http"` takes its timing from.
 *
 * @since 0.1.0
 * @category Cache
 */

import { Array as Arr, Boolean as Bool, Match, Option, Schema, SchemaGetter } from "effect"

/**
 * How long a response may be used, as its server said in standard HTTP headers.
 *
 * A route with `freshness: "http"` takes its timing from the response its loader
 * hands to `respond`, instead of from `staleTime`:
 * - fresh for `max-age` minus `Age` (what a CDN already held it for);
 * - then drawn while it is loaded again behind it, for `stale-while-revalidate`;
 * - past both, not drawn at all: the next read waits for the network.
 * `no-cache` makes it stale at once: drawn while it is asked again behind it (its
 * `ETag` makes that a `304` when nothing changed), unless the query waits for that
 * answer (`whenStale: "wait"`). `must-revalidate` is never drawn stale. `no-store`
 * keeps it for nobody but the screen that asked.
 *
 * Nothing on the server has to know about the router: these are the headers any
 * API or CDN sends. Without them, the route's `staleTime` applies as before.
 *
 * @since 0.1.0
 * @category Cache
 */
export const Freshness = /*#__PURE__*/ Schema.Struct({
  /** Milliseconds it is fresh from now; null when the response does not say, and the
   * route's `staleTime` applies. */
  freshFor: /*#__PURE__*/ Schema.NullOr(Schema.Number),
  /** Milliseconds after that during which it may be drawn while it loads again. */
  staleFor: Schema.Number,
  /** False for `no-store`. */
  keep: Schema.Boolean,
})
export type Freshness = typeof Freshness.Type

/** The greatest delta-seconds a cache needs to tell apart (RFC 9111 §1.2.2): a larger
 * value is read as this one. */
const GREATEST_DELTA = 2147483648

/** `delta-seconds`: one or more decimal digits, and nothing else (no sign, no point,
 * no exponent: `1e3` is not a number of seconds).
 *
 * @since 0.1.0
 * @category Cache
 */
export const Seconds = /*#__PURE__*/ Schema.String.check(/*#__PURE__*/ Schema.isPattern(/^[0-9]+$/)).pipe(
  /*#__PURE__*/ Schema.decodeTo(Schema.Number, {
    decode: /*#__PURE__*/ SchemaGetter.transform((digits) => Math.min(Number(digits), GREATEST_DELTA)),
    encode: /*#__PURE__*/ SchemaGetter.transform((seconds) => String(seconds)),
  }),
)
const Flag = /*#__PURE__*/ Schema.Literal(true)

/** `no-cache`, with or without the fields it names (`no-cache="Set-Cookie"`): the
 * router keeps no fields apart from the body, so either is read as plain `no-cache`,
 * the stricter reading. */
const NoCache = /*#__PURE__*/ Schema.Union([Flag, Schema.String]).pipe(
  /*#__PURE__*/ Schema.decodeTo(Flag, {
    decode: /*#__PURE__*/ SchemaGetter.transform((): true => true),
    encode: /*#__PURE__*/ SchemaGetter.transform((): true => true),
  }),
)

/** The directives of `Cache-Control` the router reads, decoded from the header.
 *
 * @since 0.1.0
 * @category Cache
 */
export const CacheControl = /*#__PURE__*/ Schema.Struct({
  "max-age": /*#__PURE__*/ Schema.optionalKey(Seconds),
  "stale-while-revalidate": /*#__PURE__*/ Schema.optionalKey(Seconds),
  "no-cache": /*#__PURE__*/ Schema.optionalKey(NoCache),
  "no-store": /*#__PURE__*/ Schema.optionalKey(Flag),
  "must-revalidate": /*#__PURE__*/ Schema.optionalKey(Flag),
})
export type CacheControl = typeof CacheControl.Type

// The grammar of RFC 9111 §5.2, as it is written there.
const TOKEN = "[!#$%&'*+\\-.^_`|~0-9A-Za-z]+"
const QUOTED = '"((?:[^"\\\\]|\\\\[\\s\\S])*)"'
/** Up to the next comma outside quotes: a comma inside a quoted string is part of its
 * value, and a string never closed takes the rest of the header. */
const UP_TO_COMMA = /(?:[^",]|"(?:[^"\\]|\\[\s\S]?)*"?)*(?:,|$)/g
/** `token [ "=" ( token / quoted-string ) ]`, with optional whitespace around each. */
const DIRECTIVE = new RegExp(`^[ \\t]*(${TOKEN})[ \\t]*(?:=[ \\t]*(?:(${TOKEN})|${QUOTED})[ \\t]*)?,?$`)

/** A quoted string's text: each escaped character is itself. */
const unquoted = (text: string): string => text.replace(/\\([\s\S])/g, "$1")

/** One directive of the header, if it fits the grammar: its name, and its value (a
 * directive with no value is `true`; a value is its text, unquoted). */
const directiveIn = (text: string): Option.Option<readonly [string, string | true]> =>
  Option.map(
    Option.fromNullishOr(DIRECTIVE.exec(text)),
    ([, name = "", token, quoted]): readonly [string, string | true] => [
      name.toLowerCase(),
      Option.getOrElse(
        Option.firstSomeOf<string | true>([
          Option.fromNullishOr(token),
          Option.map(Option.fromNullishOr(quoted), unquoted),
        ]),
        (): true => true,
      ),
    ],
  )

/**
 * The header's directives, as RFC 9111 §5.2 writes them: `token [ "=" ( token /
 * quoted-string ) ]`, separated by commas, with optional whitespace around them. A
 * comma inside a quoted string is part of its value. A directive that does not fit
 * the grammar is skipped up to the next comma; the first of two with one name wins.
 * A directive with no value is `true`; a value is its text, unquoted.
 *
 * @since 0.1.0
 * @category Cache
 */
export const directivesOf = (header: string): ReadonlyMap<string, string | true> =>
  new Map(
    Arr.dedupeWith(
      Arr.getSomes(Array.from(header.matchAll(UP_TO_COMMA), ([text]) => directiveIn(text))),
      ([name], [other]) => name === other,
    ),
  )

/** The directives the router reads, decoded: a value that does not decode (a negative
 * age, a word, `1e3`) is left out, as a cache would. */
const controlOf = (header: string): CacheControl => {
  const raw = directivesOf(header)
  // Each field decoded by its own schema; the whole is then what CacheControl says.
  const decoded: unknown = Object.fromEntries(
    Arr.getSomes(
      Object.entries(CacheControl.fields).map(([name, field]) =>
        Option.fromNullishOr(raw.get(name)).pipe(
          Option.flatMap(Schema.decodeUnknownOption(field)),
          Option.map((value) => [name, value] as const),
        ),
      ),
    ),
  )
  return Option.getOrElse(Option.liftPredicate(decoded, Schema.is(CacheControl)), () => ({}))
}

const Age = Seconds

/** How long the response has been held already, as its `Age` says: none said, none. */
const ageOf = (headers: Headers): number =>
  Option.getOrElse(Option.flatMap(Option.fromNullishOr(headers.get("age")), Schema.decodeUnknownOption(Age)), () => 0)

/** The timing `max-age` and `stale-while-revalidate` give at this age, if either is said. */
const windows = (
  control: CacheControl,
  age: number,
  staleFor: (seconds: number) => number,
): Option.Option<Freshness> => {
  const maxAge = Option.fromNullishOr(control["max-age"])
  const swr = Option.fromNullishOr(control["stale-while-revalidate"])
  const fresh = Option.getOrElse(maxAge, () => 0)
  const stale = Option.getOrElse(swr, () => 0)
  return Bool.match(Option.isSome(maxAge) || Option.isSome(swr), {
    // must-revalidate alone: fresh for the route's staleTime, never drawn stale after it.
    onFalse: () =>
      Option.map(
        Option.liftPredicate(control, (said) => said["must-revalidate"] === true),
        (): Freshness => ({
          freshFor: null,
          staleFor: 0,
          keep: true,
        }),
      ),
    onTrue: () =>
      Option.some({
        freshFor: Math.max(0, fresh - age) * 1000,
        staleFor: staleFor(Math.max(0, stale - Math.max(0, age - fresh))) * 1000,
        keep: true,
      }),
  })
}

/** Reads `Cache-Control` and `Age`. None when the response says nothing of its timing.
 *
 * @since 0.1.0
 * @category Cache
 */
export const fromHeaders = (headers: Headers): Option.Option<Freshness> =>
  Option.fromNullishOr(headers.get("cache-control")).pipe(
    Option.filter((header) => header !== ""),
    Option.flatMap((header) => {
      const control = controlOf(header)
      // must-revalidate: once stale it may not be used without asking the server first,
      // whatever stale-while-revalidate says.
      const staleFor = (seconds: number) =>
        Bool.match(control["must-revalidate"] === true, { onTrue: () => 0, onFalse: () => seconds })
      return Match.value(control).pipe(
        Match.when({ "no-store": true }, () => Option.some<Freshness>({ freshFor: 0, staleFor: 0, keep: false })),
        // no-cache: stale at once, and drawn while it is asked again behind it (with
        // If-None-Match: a 304 keeps it, a 200 replaces it). A query that must never be
        // seen old (prices, permissions) says whenStale: "wait" instead.
        Match.when({ "no-cache": true }, () =>
          Option.some<Freshness>({ freshFor: 0, staleFor: staleFor(Number.POSITIVE_INFINITY), keep: true }),
        ),
        Match.orElse((said) => windows(said, ageOf(headers), staleFor)),
      )
    }),
  )

/** Reads `Cache-Control` and `Age` of whatever a loader hands to `respond`: a response,
 * or its headers alone. None when it says nothing of its timing.
 *
 * @since 0.1.0
 * @category Cache
 */
export const fromResponse = (response: Response | Headers): Option.Option<Freshness> =>
  fromHeaders(
    Match.value(response).pipe(
      Match.when(isResponse, (whole) => whole.headers),
      Match.orElse((headers) => headers),
    ),
  )

const isResponse = (given: Response | Headers): given is Response => given instanceof Response

/** The stricter of two timings: fresh, and drawn stale, for as long as both allow, and
 * kept only if both may be. A timing that does not say how long it is fresh leaves it
 * to the other.
 *
 * @since 0.1.0
 * @category Cache
 */
export const shortest = (a: Freshness, b: Freshness): Freshness => {
  const said = Arr.getSomes([Option.fromNullishOr(a.freshFor), Option.fromNullishOr(b.freshFor)])
  return {
    freshFor: Option.getOrNull(
      Option.map(Option.liftPredicate(said, Arr.isReadonlyArrayNonEmpty), (each) => Math.min(...each)),
    ),
    staleFor: Math.min(a.staleFor, b.staleFor),
    keep: a.keep && b.keep,
  }
}

/** Both timings, the stricter of each, when there are two; the one there is, else.
 *
 * @since 0.1.0
 * @category Cache
 */
export const combined = (a: Option.Option<Freshness>, b: Option.Option<Freshness>): Option.Option<Freshness> =>
  Option.match(Option.all([a, b]), {
    onSome: ([one, other]) => Option.some(shortest(one, other)),
    onNone: () => Option.orElse(a, () => b),
  })

/** How long a route's data is fresh: its `staleTime`, or what its response's
 * `Cache-Control` says.
 *
 * @since 0.1.0
 * @category Cache
 */
export const FreshnessMode = /*#__PURE__*/ Schema.Literals(["staleTime", "http"])
export type FreshnessMode = typeof FreshnessMode.Type
