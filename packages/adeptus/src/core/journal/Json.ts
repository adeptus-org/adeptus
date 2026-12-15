import { Effect, Option, Schema } from "effect"
import type { Codec } from "../cache/CacheContract"

/**
 * A loader's answer as JSON, and back: through the route's schema when it has one (a
 * date stays a date), else as it is if it is JSON already. What a journal keeps and a
 * replay answers with.
 */
const isJson = /*#__PURE__*/ Schema.is(Schema.Json)

export const encode = (codec: Option.Option<Codec>, value: unknown): Option.Option<Schema.Json> =>
  Option.match(codec, {
    onNone: () => Option.liftPredicate(value, isJson),
    onSome: (codec) => Option.filter(Schema.encodeUnknownOption(Schema.toCodecJson(codec))(value), isJson),
  })

export const decode = (codec: Option.Option<Codec>, json: Schema.Json): Effect.Effect<unknown> =>
  Option.match(codec, {
    onNone: () => Effect.succeed(json),
    onSome: (codec) => Effect.orDie(Schema.decodeUnknownEffect(Schema.toCodecJson(codec))(json)),
  })
