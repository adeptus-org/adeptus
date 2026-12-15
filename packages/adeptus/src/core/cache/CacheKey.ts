import { Effect, Schema } from "effect"
import { DataKey } from "../Ids"
import { cacheFailureOwner, cacheOwner } from "./CacheContract"

/** Internal capabilities, intentionally absent from the public package exports. */
export { cacheFailureOwner, cacheOwner }
export const decodeBase: unique symbol = Symbol("adeptus/cache/decode")
export const dataKeyOfMatch: unique symbol = Symbol("adeptus/route/dataKey")

/**
 * A value a cache was asked to hold that does not fit its key: another owner's name, or a value its schema does not decode.
 *
 * @since 0.2.0
 * @category Cache
 */
export class InvalidCacheWrite
  extends /*#__PURE__*/ Schema.TaggedError<InvalidCacheWrite>()("InvalidCacheWrite", {
    key: Schema.String,
    issue: Schema.String,
  })
{
  override get message() {
    return `The value for ${this.key} does not match its schema:\n${this.issue}`
  }
}

/**
 * A cache entry's runtime evidence stays with its key all the way to a typed mutation.
 *
 * @since 0.2.0
 * @category Cache
 */
export class CacheKey<in out A> {
  private constructor(
    readonly name: DataKey,
    owner: object,
    readonly schema: Schema.Codec<unknown, unknown> | undefined,
    private readonly decode: (value: unknown) => Effect.Effect<A>,
  ) {
    this[cacheOwner] = owner
  }

  readonly [cacheOwner]: object

  static fromSchema<S extends Schema.Codec<unknown, unknown>>(name: string, schema: S): CacheKey<S["Type"]> {
    const decode = Schema.decodeUnknownEffect(Schema.toType(schema))
    return new CacheKey(DataKey.make(name), schema.ast, schema, (value) =>
      decode(value).pipe(
        Effect.catch((issue) => Effect.die(new InvalidCacheWrite({ key: name, issue: issue.message }))),
      ),
    )
  }

  /** A loader without a codec owns its entries exclusively; its descriptor witnesses A. */
  static fromRoute(name: DataKey, descriptor: object): CacheKey<unknown> {
    return new CacheKey(name, descriptor, undefined, Effect.succeed)
  }

  [decodeBase](owner: object | undefined, value: unknown): Effect.Effect<A> {
    return owner === this[cacheOwner] ? this.decode(value) : Effect.die(contractMismatch(this.name))
  }

  toString(): string {
    return this.name
  }
}

/** A key for a value of the app's own in the store: named `name`, its value decoded
 * and checked by `schema`. What `store.set` and `store.update` take.
 *
 * @since 0.1.0
 * @category Cache
 */
export const key = <S extends Schema.Codec<unknown, unknown>>(name: string, schema: S): CacheKey<S["Type"]> =>
  CacheKey.fromSchema(name, schema)
export const routeKey = (name: DataKey, descriptor: object): CacheKey<unknown> => CacheKey.fromRoute(name, descriptor)

export const contractMismatch = (name: string) =>
  new InvalidCacheWrite({
    key: name,
    issue:
      "This name is already in use with a different cache contract. Routes sharing data must use the same data schema.",
  })
