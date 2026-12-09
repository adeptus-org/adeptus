import { Effect, Schema } from "effect"

/** Internal capabilities, intentionally absent from the public package exports. */
export const cacheOwner: unique symbol = Symbol("effect-router/cache/owner")
export const cacheFailureOwner: unique symbol = Symbol("effect-router/cache/failureOwner")
export const decodeBase: unique symbol = Symbol("effect-router/cache/decode")
export const bindCacheKey: unique symbol = Symbol("effect-router/cache/bind")
export const dataKeyOfMatch: unique symbol = Symbol("effect-router/route/dataKey")

export class InvalidCacheWrite extends Schema.TaggedError<InvalidCacheWrite>()("InvalidCacheWrite", {
  key: Schema.String,
  issue: Schema.String,
}) {}

/** A cache entry's runtime evidence stays with its key all the way to a typed mutation. */
export class CacheKey<in out A> {
  private constructor(
    readonly name: string,
    owner: object,
    readonly schema: Schema.Codec<unknown, unknown> | undefined,
    private readonly decode: (value: unknown) => Effect.Effect<A>,
  ) { this[cacheOwner] = owner }

  readonly [cacheOwner]: object

  static fromSchema<S extends Schema.Codec<unknown, unknown>>(name: string, schema: S): CacheKey<S["Type"]> {
    const decode = Schema.decodeUnknownEffect(Schema.toType(schema))
    return new CacheKey(name, schema.ast, schema, (value) =>
      decode(value).pipe(Effect.catch((issue) => Effect.die(new InvalidCacheWrite({ key: name, issue: issue.message })))))
  }

  /** A loader without a codec owns its entries exclusively; its descriptor witnesses A. */
  static fromRoute(name: string, descriptor: object): CacheKey<unknown> {
    return new CacheKey(name, descriptor, undefined, Effect.succeed)
  }

  [decodeBase](owner: object | undefined, value: unknown): Effect.Effect<A> {
    return owner === this[cacheOwner] ? this.decode(value) : Effect.die(contractMismatch(this.name))
  }

  toString(): string { return this.name }
}

export const key = CacheKey.fromSchema
export const routeKey = CacheKey.fromRoute

export const contractMismatch = (name: string) =>
  new InvalidCacheWrite({ key: name, issue: "This name is already in use with a different cache contract. Routes sharing data must use the same data schema." })
