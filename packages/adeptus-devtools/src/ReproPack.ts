import { Boolean as Bool, DateTime, Effect, Match, Predicate, Schema } from "effect"
import { identity } from "effect/Function"
import { Inspector, Journal } from "@adeptus/core"

const REDACTED_KEYS = new Set(["email", "token", "password", "passwd", "secret", "authorization", "apikey", "api_key", "cookie"])

/** Recursively redacts sensitive fields before exporting a shareable `.repro.json` pack. */
export const redactValue: (value: unknown) => unknown = Match.type<unknown>().pipe(
  Match.when(Array.isArray, values => values.map(redactValue)),
  Match.when(Predicate.isObject, value => {
    const out: Record<string, unknown> = Object.create(null)
    for (const [key, child] of Object.entries(value)) {
      out[key] = Bool.match(REDACTED_KEYS.has(key.toLowerCase()), {
        onTrue: () => "[REDACTED]",
        onFalse: () => redactValue(child),
      })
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
