import { Option, Schema } from "effect"

/**
 * How long a response may be used, as its server said in standard HTTP headers.
 *
 * A route with `freshness: "http"` takes its timing from the response its loader
 * hands to `respond`, instead of from `staleTime`:
 * - fresh for `max-age` minus `Age` (what a CDN already held it for);
 * - then drawn while it is loaded again behind it, for `stale-while-revalidate`;
 * - past both, not drawn at all: the next read waits for the network.
 * `no-cache` makes it stale at once and never drawn without asking again, and
 * `no-store` keeps it for nobody but the screen that asked.
 *
 * Nothing on the server has to know about the router: these are the headers any
 * API or CDN sends. Without them, the route's `staleTime` applies as before.
 */
export const Freshness = Schema.Struct({
  /** Milliseconds it is fresh from now. */
  freshFor: Schema.Number,
  /** Milliseconds after that during which it may be drawn while it loads again. */
  staleFor: Schema.Number,
  /** False for `no-store`. */
  keep: Schema.Boolean,
})
export type Freshness = typeof Freshness.Type

const Seconds = Schema.FiniteFromString.check(Schema.isGreaterThanOrEqualTo(0))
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

/** The header as name and value pairs; a directive with no value is `true`. A value
 * that does not decode (a negative age, a word) is left out, as a cache would. */
const directivesOf = (header: string): CacheControl => {
  const raw: Record<string, string | true> = {}
  for (const part of header.split(",")) {
    const [name, value] = part.trim().split("=", 2)
    if (name) raw[name.toLowerCase()] = value?.replace(/^"|"$/g, "") ?? true
  }
  const decoded: Record<string, unknown> = {}
  for (const [name, field] of Object.entries(CacheControl.fields)) {
    if (!(name in raw)) continue
    const value = Schema.decodeUnknownOption(field as unknown as Schema.Codec<unknown, unknown>)(raw[name])
    if (Option.isSome(value)) decoded[name] = value.value
  }
  return decoded as CacheControl
}

const Age = Schema.FiniteFromString.check(Schema.isGreaterThanOrEqualTo(0))

/** Reads `Cache-Control` and `Age`. None when the response says nothing of its timing. */
export function fromHeaders(headers: Headers): Freshness | undefined {
  const header = headers.get("cache-control")
  if (!header) return undefined
  const control = directivesOf(header)
  if (control["no-store"]) return { freshFor: 0, staleFor: 0, keep: false }
  const maxAge = control["no-cache"] ? 0 : control["max-age"]
  const swr = control["stale-while-revalidate"]
  if (maxAge === undefined && swr === undefined) return undefined
  const age = Option.getOrElse(Schema.decodeUnknownOption(Age)(headers.get("age") ?? "0"), () => 0)
  const fresh = Math.max(0, (maxAge ?? 0) - age)
  // no-cache and must-revalidate: once stale (no-cache: at once) it may not be used
  // without asking the server first, whatever stale-while-revalidate says.
  const staleFor = control["must-revalidate"] || control["no-cache"]
    ? 0
    : Math.max(0, (swr ?? 0) - Math.max(0, age - (maxAge ?? 0)))
  return { freshFor: fresh * 1000, staleFor: staleFor * 1000, keep: true }
}

