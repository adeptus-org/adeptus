import { DateTime, Effect, Match, Option, Predicate, Schema } from "effect"
import { identity } from "effect/Function"
import { Inspector, Journal } from "@adeptus/core"

/** Names of fields and query parameters whose values are withheld from a pack:
 * credentials, tokens, keys, sessions, cookies and contact details, however cased or
 * joined (`accessToken`, `refresh_token`, `x-api-key`, `sessionId`). A cache `key`
 * alone is not one. */
export const sensitiveName =
  /token|secret|passw(?:or)?d|pwd|session|cookie|credential|auth|bearer|api[-_]?key|private[-_]?key|access[-_]?key|signature|email/i

/** The names an app adds to `sensitiveName`: a field or query parameter that matches
 * any of them is withheld too. */
export type Redaction = ReadonlyArray<RegExp>

/** A redaction pattern as it crosses to a pop-out window. */
export const RedactionRule = Schema.Struct({ source: Schema.String, flags: Schema.String })
export type RedactionRule = typeof RedactionRule.Type

export const toRules = (redaction: Redaction): Array<RedactionRule> =>
  redaction.map(({ source, flags }) => ({ source, flags }))

const compile = Option.liftThrowable((source: string, flags: string) => new RegExp(source, flags))

/** The patterns a peer sent, without any this engine cannot compile. */
export const fromRules = (rules: ReadonlyArray<RedactionRule>): Redaction =>
  rules.flatMap(({ source, flags }) => Option.toArray(compile(source, flags)))

const redacted = "[REDACTED]"

const sensitive = (redaction: Redaction) => (name: string) =>
  sensitiveName.test(name) ||
  redaction.some((pattern) => {
    // A global or sticky pattern remembers where its last match ended.
    pattern.lastIndex = 0
    return pattern.test(name)
  })

/** An address whose query names a sensitive parameter keeps the parameter, without its value. */
const redactQuery = (isSensitive: (name: string) => boolean) => (text: string) => {
  const query = text.indexOf("?")
  if (query < 0 || !(text.startsWith("/") || /^https?:\/\//.test(text))) return text
  const end = text.indexOf("#", query)
  const search = text.slice(query + 1, end < 0 ? undefined : end)
  const params = new URLSearchParams(search)
  if (![...params.keys()].some(isSensitive)) return text
  for (const name of new Set(params.keys())) if (isSensitive(name)) params.set(name, redacted)
  return text.slice(0, query + 1) + params.toString() + (end < 0 ? "" : text.slice(end))
}

/** Recursively redacts sensitive fields, and sensitive query parameters of addresses,
 * before exporting a shareable `.repro.json` pack: the names `sensitiveName` matches
 * and those the app's `redaction` adds. */
export const redactValue = (redaction: Redaction): ((value: unknown) => unknown) => {
  const isSensitive = sensitive(redaction)
  const redact: (value: unknown) => unknown = Match.type<unknown>().pipe(
    Match.when(Array.isArray, (values) => values.map(redact)),
    Match.when(Predicate.isString, redactQuery(isSensitive)),
    Match.when(Predicate.isObject, (value) => {
      const out: Record<string, unknown> = Object.create(null)
      for (const [key, child] of Object.entries(value)) {
        out[key] = isSensitive(key) ? redacted : redact(child)
      }
      return out
    }),
    Match.orElse(identity),
  )
  return redact
}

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
  decode(raw).pipe(Effect.mapError((error) => new InvalidReproPack({ issue: error.message })))

export const parseReproPack = Schema.decodeUnknownOption(wire)
const eventOf = Schema.decodeUnknownSync(Journal.RouterEvent)

export const buildReproPack = (options: {
  readonly events: ReadonlyArray<Journal.RouterEvent>
  readonly snapshot: Inspector.RouterInspectionSnapshot | null
  readonly origin: string
  readonly redaction: Redaction
}): ReproPack => {
  const redact = redactValue(options.redaction)
  return {
    version: 1,
    createdAt: DateTime.formatIso(DateTime.nowUnsafe()),
    origin: options.origin,
    href: options.snapshot?.href ?? "/",
    events: options.events.map((e) => eventOf(redact(e))),
    rules: options.snapshot?.rules ?? [],
    cacheCount: options.snapshot?.cache.length ?? 0,
  }
}
