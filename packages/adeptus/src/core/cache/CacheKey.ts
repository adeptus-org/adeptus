import { Effect, Schema } from "effect"
import { DataKey } from "../Ids"
import { cacheFailureOwner, cacheOwner } from "./CacheContract"
import type { Codec, ReadOptions } from "./CacheContract"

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

// For a cache of one's own (the `Cache` port): what a key and a read carry, read
// without the symbols the router writes them with, and a value checked against them.

/** The contract a key's value is held under: who owns its name, and its codec when it
 * has one (a route's own data has none).
 *
 * @since 0.2.0
 * @category Cache
 */
export const contractOf = <A>(key: CacheKey<A>): { readonly owner: object; readonly schema: Codec | undefined } => ({
  owner: key[cacheOwner],
  schema: key.schema,
})

/**
 * The owner a read claims for its key: its reader's, else its schema's.
 *
 * @since 0.2.0
 * @category Cache
 */
export const ownerOfRead = (options: ReadOptions): object | undefined => options[cacheOwner] ?? options.schema?.ast

/** A value written by `key`, as the type it promises: checked against the owner the
 * cache holds the key's name under (the one its first reader claimed, `claim`), and
 * decoded by its schema. A different owner or a value that does not decode is a defect
 * (`InvalidCacheWrite`): what `set` and `update` of a cache take as their input.
 *
 * @since 0.2.0
 * @category Cache
 */
export const decodeWith = <A>(key: CacheKey<A>, owner: object | undefined, value: unknown): Effect.Effect<A> =>
  key[decodeBase](owner, value)
