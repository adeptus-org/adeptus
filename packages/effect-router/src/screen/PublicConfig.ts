import { Context, Effect, Layer, Option, Schema } from "effect"
import type { ServerPayload } from "../core/ServerPayload"

/**
 * Typed server-to-client public configuration: a single `Schema` defines both the
 * Effect `Context.Service` consumed on the client and the JSON codec used to ship
 * values inside the SSR payload (`ServerPayload.config`).
 */

/** A public config could not be read or decoded on the client. */
export class InvalidPublicConfig extends Schema.TaggedError<InvalidPublicConfig>()("InvalidPublicConfig", {
  key: Schema.String,
  reason: Schema.Literals(["Missing", "DecodeFailed"]),
  issue: Schema.optional(Schema.String),
}) {
  override get message() {
    return this.reason === "Missing"
      ? `PublicConfig "${this.key}" was not found in the server payload.`
      : `PublicConfig "${this.key}" failed to decode${this.issue ? `: ${this.issue}` : ""}.`
  }
}

/** An encoded config entry ready to be attached to `ServerRouter.handler({ config })`. */
export interface EncodedPublicConfig {
  readonly _tag: "EncodedPublicConfig"
  readonly key: string
  readonly value: unknown
}

/** One or more encoded config entries handed to `ServerRouter.handler`. */
export type ConfigInput = EncodedPublicConfig | ReadonlyArray<EncodedPublicConfig>

/** A schema whose encoding and decoding require no services (JSON-serializable config). */
export type ConfigSchema = Schema.Codec<any, any, never, never>

/** The class returned by `PublicConfig.Service<Self>()(id, schema)`. */
export type ConfigServiceClass<Self, Id extends string, S extends ConfigSchema> =
  Context.ServiceClass<Self, Id, Schema.Schema.Type<S>> & {
    readonly schema: S
    /** Encodes a config value synchronously for `ServerRouter.handler({ config })`. */
    readonly encode: (value: Schema.Schema.Type<S>) => EncodedPublicConfig
    /** Encodes a config value as an Effect. */
    readonly encodeEffect: (value: Schema.Schema.Type<S>) => Effect.Effect<EncodedPublicConfig, Schema.SchemaError>
    /** Decodes an unknown wire value using this config's `Schema`. */
    readonly decode: (raw: unknown) => Effect.Effect<Schema.Schema.Type<S>, InvalidPublicConfig>
    /** Extracts and decodes this config from a `ServerPayload`. */
    readonly fromPayload: (payload: Pick<ServerPayload, "config">) => Effect.Effect<Schema.Schema.Type<S>, InvalidPublicConfig>
    /** Provides a value directly (useful in tests or non-SSR environments). */
    readonly layer: (value: Schema.Schema.Type<S>) => Layer.Layer<Self>
  }

/**
 * Declares a typed public config service backed by an Effect `Schema`:
 *
 * ```ts
 * export class AppConfig extends PublicConfig.Service<AppConfig>()("app/Config", Schema.Struct({
 *   apiOrigin: Schema.String,
 *   session: Schema.String,
 * })) {}
 * ```
 */
export const Service = <Self>() =>
<const Id extends string, S extends ConfigSchema>(
  id: Id,
  schema: S,
): ConfigServiceClass<Self, Id, S> => {
  const Base = Context.Service<Self, Schema.Schema.Type<S>>()(id)
  const encodeSync = Schema.encodeSync(schema)
  const encodeEff = Schema.encodeEffect(schema)
  const decodeUnknown = Schema.decodeUnknownEffect(schema)

  const decode = (raw: unknown): Effect.Effect<Schema.Schema.Type<S>, InvalidPublicConfig> =>
    decodeUnknown(raw).pipe(
      Effect.mapError((error) => new InvalidPublicConfig({
        key: id,
        reason: "DecodeFailed",
        issue: error.message,
      })),
    )

  const fromPayload = (payload: Pick<ServerPayload, "config">): Effect.Effect<Schema.Schema.Type<S>, InvalidPublicConfig> =>
    Option.match(
      Option.flatMap(Option.fromNullishOr(payload.config), (bag) =>
        Object.hasOwn(bag, id) ? Option.some(bag[id]) : Option.none()),
      {
        onNone: () => Effect.fail(new InvalidPublicConfig({ key: id, reason: "Missing" })),
        onSome: decode,
      },
    )

  return class extends Base {
    static readonly schema = schema
    static readonly encode = (value: Schema.Schema.Type<S>): EncodedPublicConfig =>
      Object.freeze({ _tag: "EncodedPublicConfig", key: id, value: encodeSync(value) })
    static readonly encodeEffect = (value: Schema.Schema.Type<S>): Effect.Effect<EncodedPublicConfig, Schema.SchemaError> =>
      Effect.map(encodeEff(value), (encoded): EncodedPublicConfig =>
        Object.freeze({ _tag: "EncodedPublicConfig", key: id, value: encoded }))
    static readonly decode = decode
    static readonly fromPayload = fromPayload
    static readonly layer = (value: Schema.Schema.Type<S>): Layer.Layer<Self> => Layer.succeed(Base, value)
  }
}

/** Normalizes one or more `EncodedPublicConfig` entries into a plain record for `ServerPayload.config`. */
export const collectConfig = (input: ConfigInput | undefined): Readonly<Record<string, unknown>> | undefined => {
  if (input === undefined) return undefined
  const entries = Array.isArray(input) ? input : [input]
  if (entries.length === 0) return undefined
  const bag: Record<string, unknown> = {}
  for (const entry of entries) bag[entry.key] = entry.value
  return bag
}
