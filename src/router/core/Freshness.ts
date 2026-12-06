import { Option, Schema, SchemaGetter } from "effect"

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
 */
export const Freshness = Schema.Struct({
  /** Milliseconds it is fresh from now; null when the response does not say, and the
   * route's `staleTime` applies. */
  freshFor: Schema.NullOr(Schema.Number),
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
 * no exponent: `1e3` is not a number of seconds). */
const Seconds = Schema.String.check(Schema.isPattern(/^[0-9]+$/)).pipe(
  Schema.decodeTo(Schema.Number, {
    decode: SchemaGetter.transform((digits) => Math.min(Number(digits), GREATEST_DELTA)),
    encode: SchemaGetter.transform((seconds) => String(seconds)),
  }),
)
const Flag = Schema.Literal(true)

/** The directives of `Cache-Control` the router reads, decoded from the header. */
export const CacheControl = Schema.Struct({
  "max-age": Schema.optionalKey(Seconds),
  "stale-while-revalidate": Schema.optionalKey(Seconds),
  "no-cache": Schema.optionalKey(Flag),
  "no-store": Schema.optionalKey(Flag),
  "must-revalidate": Schema.optionalKey(Flag),
})
export type CacheControl = typeof CacheControl.Type

const TCHAR = /[!#$%&'*+\-.^_`|~0-9A-Za-z]/

/**
 * The header's directives, as RFC 9111 §5.2 writes them: `token [ "=" ( token /
 * quoted-string ) ]`, separated by commas, with optional whitespace around them. A
 * comma inside a quoted string is part of its value. A directive that does not fit
 * the grammar is skipped up to the next comma; the first of two with one name wins.
 * A directive with no value is `true`; a value is its text, unquoted.
 */
export function directivesOf(header: string): ReadonlyMap<string, string | true> {
  const found = new Map<string, string | true>()
  let at = 0
  const skipSpace = () => {
    while (header[at] === " " || header[at] === "\t") at++
  }
  /** On to the next comma outside quotes, past a directive that does not parse. */
  const skipDirective = () => {
    let quoted = false
    for (; at < header.length; at++) {
      const char = header[at]
      if (quoted && char === "\\") at++
      else if (char === "\"") quoted = !quoted
      else if (char === "," && !quoted) return
    }
  }
  const token = () => {
    const start = at
    while (at < header.length && TCHAR.test(header[at]!)) at++
    return header.slice(start, at)
  }
  const quoted = (): string | null => {
    at++ // the opening quote
    let value = ""
    for (; at < header.length; at++) {
      const char = header[at]!
      if (char === "\"") {
        at++
        return value
      }
      if (char === "\\") {
        at++
        if (at >= header.length) return null
        value += header[at]
      } else value += char
    }
    return null // never closed
  }
  while (at < header.length) {
    skipSpace()
    const name = token().toLowerCase()
    skipSpace()
    let value: string | true | null = true
    if (header[at] === "=") {
      at++
      skipSpace()
      value = header[at] === "\"" ? quoted() : token() || null
      skipSpace()
    }
    const ends = at >= header.length || header[at] === ","
    if (name && value !== null && ends) {
      if (!found.has(name)) found.set(name, value)
    } else skipDirective()
    at++ // the comma
  }
  return found
}

/** The directives the router reads, decoded: a value that does not decode (a negative
 * age, a word, `1e3`) is left out, as a cache would. */
const controlOf = (header: string): CacheControl => {
  const raw = directivesOf(header)
  const decoded: Record<string, unknown> = {}
  for (const [name, field] of Object.entries(CacheControl.fields)) {
    if (!raw.has(name)) continue
    // `no-cache="Set-Cookie"` names fields not to reuse: the router keeps no fields
    // apart from the body, so it is read as plain `no-cache`, the stricter reading.
    if (name === "no-cache") {
      decoded[name] = true
      continue
    }
    const value = Schema.decodeUnknownOption(field)(raw.get(name))
    if (Option.isSome(value)) decoded[name] = value.value
  }
  // Each field decoded by its own schema; the whole is then what CacheControl says.
  return Schema.is(CacheControl)(decoded) ? decoded : {}
}

const Age = Seconds

/** Reads `Cache-Control` and `Age`. None when the response says nothing of its timing. */
export function fromHeaders(headers: Headers): Freshness | undefined {
  const header = headers.get("cache-control")
  if (!header) return undefined
  const control = controlOf(header)
  if (control["no-store"]) return { freshFor: 0, staleFor: 0, keep: false }
  const maxAge = control["no-cache"] ? 0 : control["max-age"]
  const swr = control["stale-while-revalidate"]
  // must-revalidate alone: fresh for the route's staleTime, never drawn stale after it.
  if (maxAge === undefined && swr === undefined) {
    return control["must-revalidate"] ? { freshFor: null, staleFor: 0, keep: true } : undefined
  }
  const age = Option.getOrElse(Schema.decodeUnknownOption(Age)(headers.get("age") ?? "0"), () => 0)
  const fresh = Math.max(0, (maxAge ?? 0) - age)
  // must-revalidate: once stale it may not be used without asking the server first,
  // whatever stale-while-revalidate says. no-cache: stale at once, and drawn while it
  // is asked again behind it (a decision of the app's, NOTES.md: frescura por HTTP).
  const staleFor = control["must-revalidate"]
    ? 0
    : control["no-cache"]
    ? Number.POSITIVE_INFINITY
    : Math.max(0, (swr ?? 0) - Math.max(0, age - (maxAge ?? 0)))
  return { freshFor: fresh * 1000, staleFor: staleFor * 1000, keep: true }
}

/** The stricter of two timings: fresh, and drawn stale, for as long as both allow, and
 * kept only if both may be. */
export const shortest = (a: Freshness, b: Freshness): Freshness => {
  const fresh = a.freshFor === null ? b.freshFor : b.freshFor === null ? a.freshFor : Math.min(a.freshFor, b.freshFor)
  return { freshFor: fresh, staleFor: Math.min(a.staleFor, b.staleFor), keep: a.keep && b.keep }
}

/** Both timings, the stricter of each, when there are two; the one there is, else. */
export const combined = (a: Freshness | undefined, b: Freshness | undefined): Freshness | undefined =>
  a && b ? shortest(a, b) : a ?? b
