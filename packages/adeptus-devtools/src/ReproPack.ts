import { DateTime, Effect, Match, Predicate, Schema } from "effect"
import { identity } from "effect/Function"
import { Inspector, Journal } from "@adeptus/core"

/** Names of fields and query parameters whose values are withheld from a pack:
 * credentials, tokens, keys, sessions, cookies and contact details, however cased or
 * joined (`accessToken`, `refresh_token`, `x-api-key`, `sessionId`). A cache `key`
 * alone is not one. */
export const sensitiveName = /token|secret|passw(?:or)?d|pwd|session|cookie|credential|auth|bearer|api[-_]?key|private[-_]?key|access[-_]?key|signature|email/i

const redacted = "[REDACTED]"

/** An address whose query names a sensitive parameter keeps the parameter, without its value. */
const redactQuery = (text: string) => {
  const query = text.indexOf("?")
  if (query < 0 || !(text.startsWith("/") || /^https?:\/\//.test(text))) return text
  const end = text.indexOf("#", query)
  const search = text.slice(query + 1, end < 0 ? undefined : end)
  const params = new URLSearchParams(search)
  if (![...params.keys()].some((name) => sensitiveName.test(name))) return text
  for (const name of new Set(params.keys())) if (sensitiveName.test(name)) params.set(name, redacted)
  return text.slice(0, query + 1) + params.toString() + (end < 0 ? "" : text.slice(end))
}

/** Recursively redacts sensitive fields, and sensitive query parameters of addresses,
 * before exporting a shareable `.repro.json` pack. */
export const redactValue: (value: unknown) => unknown = Match.type<unknown>().pipe(
  Match.when(Array.isArray, values => values.map(redactValue)),
  Match.when(Predicate.isString, redactQuery),
  Match.when(Predicate.isObject, value => {
    const out: Record<string, unknown> = Object.create(null)
    for (const [key, child] of Object.entries(value)) {
      out[key] = sensitiveName.test(key) ? redacted : redactValue(child)
    }
    return out
  }),
  Match.orElse(identity),
)

export const ReproPack = Schema.Struct({
  version: Schema.Literal(1),
  createdAt: Schema.String,
  origin: Schema.String,
  href: Schema.String,
  events: Schema.Array(Journal.RouterEvent),
  rules: Schema.Array(Inspector.ChaosRule),
  cacheCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type ReproPack = typeof ReproPack.Type

export class InvalidReproPack extends Schema.TaggedError<InvalidReproPack>()("InvalidReproPack", {
  issue: Schema.String,
}) {}

const wire = Schema.fromJsonString(ReproPack)
const decode = Schema.decodeUnknownEffect(wire)
export const decodeReproPack = (raw: string) =>
  decode(raw).pipe(Effect.mapError(error => new InvalidReproPack({ issue: error.message })))

export const parseReproPack = Schema.decodeUnknownOption(wire)
const eventOf = Schema.decodeUnknownSync(Journal.RouterEvent)

export const buildReproPack = (options: {
  readonly events: ReadonlyArray<Journal.RouterEvent>
  readonly snapshot: Inspector.RouterInspectionSnapshot | null
  readonly origin: string
}): ReproPack => ({
  version: 1,
  createdAt: DateTime.formatIso(DateTime.nowUnsafe()),
  origin: options.origin,
  href: options.snapshot?.href ?? "/",
  events: options.events.map((e) => eventOf(redactValue(e))),
  rules: options.snapshot?.rules ?? [],
  cacheCount: options.snapshot?.cache.length ?? 0,
})
