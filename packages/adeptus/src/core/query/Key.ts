import { Array as Arr, Boolean as Bool, Effect, Exit, Match, Option, Order, Predicate, Schema } from "effect"
import { synchronousExit } from "../effect/synchronous"
import { DataKey } from "../Ids"
import { InvalidQueryArgs } from "../errors"
import type { Metadata } from "./Types"

/**
 * JSON with its object keys sorted, `undefined` properties dropped and `-0` kept
 * apart from `0`: `{ a, b }` and `{ b, a }` are one entry. None for a value JSON
 * cannot carry, which an args schema's JSON codec never gives.
 */
export const canonical: (u: unknown) => Option.Option<string> = (u) =>
  Match.value(u).pipe(
    Match.when(Match.null, () => Option.some("null")),
    Match.when(Match.boolean, (flag) => Option.some(String(flag))),
    Match.when(Match.string, (text) => Option.some(JSON.stringify(text))),
    Match.when(Match.number, canonicalNumber),
    Match.when(isArray, (items) => Option.map(Option.all(items.map(canonical)), (parts) => `[${parts.join(",")}]`)),
    Match.when(isPlainObject, (object) =>
      Option.map(
        Option.all(
          Arr.sort(
            Object.entries(object).filter(([, value]) => value !== undefined),
            byName,
          ).map(([name, value]) => Option.map(canonical(value), (text) => `${JSON.stringify(name)}:${text}`)),
        ),
        (parts) => `{${parts.join(",")}}`,
      ),
    ),
    Match.orElse(() => Option.none()),
  )

const isArray = (u: unknown): u is ReadonlyArray<unknown> => Array.isArray(u)
/** An object written as one (`{}`): JSON carries no other. */
const isPlainObject = (u: unknown): u is Readonly<Record<string, unknown>> =>
  Predicate.isObject(u) && [Object.prototype, null].includes(Object.getPrototypeOf(u))
const byName: Order.Order<readonly [string, unknown]> = /*#__PURE__*/ Order.mapInput(Order.String, ([name]) => name)
/** A number JSON can carry, with `-0` kept apart from `0`. */
const canonicalNumber = (n: number): Option.Option<string> =>
  Option.map(Option.liftPredicate(n, Number.isFinite), (finite) =>
    Bool.match(Object.is(finite, -0), { onTrue: () => "-0", onFalse: () => String(finite) }),
  )

/** The tag every entry of a query answers to, for `invalidateAll` and an action's `invalidates`. */
const prefix = "query:"
export const tagOf = (name: string) => `${prefix}${name}`

/** A family carries no exact argument or durable revision. */
export const queryNameOfTag = (key: string) =>
  Option.map(
    Option.liftPredicate(key, (key) => key.startsWith(prefix) && Option.isNone(queryNameOfKey(key))),
    (tag) => tag.slice(prefix.length),
  )

const decodeJson = /*#__PURE__*/ Schema.decodeUnknownOption(/*#__PURE__*/ Schema.fromJsonString(Schema.Unknown))

/** A query key ends in a complete JSON value. Names and string arguments
 * can both contain colons. A query tag alone has no encoded argument. */
export const queryNameOfKey = (key: string): Option.Option<string> => {
  if (!key.startsWith(prefix)) return Option.none()
  for (let colon = key.indexOf(":", prefix.length); colon !== -1; colon = key.indexOf(":", colon + 1)) {
    if (Option.isSome(decodeJson(key.slice(colon + 1)))) return Option.some(key.slice(prefix.length, colon))
  }
  return Option.none()
}

/** An entry's key: the query's name and its arguments, encoded with their JSON codec
 * and written canonically. What every reader of an entry uses, a route or `get`. Fails
 * with `InvalidQueryArgs` when they do not encode: they name no entry, and nothing
 * may fall back to another (the query's own tag would be every entry of it). */
export const entryKey = (definition: Metadata, args: unknown): Effect.Effect<DataKey, InvalidQueryArgs> =>
  Schema.encodeUnknownEffect(Schema.toCodecJson(definition.args))(args).pipe(
    Effect.mapError((error) => new InvalidQueryArgs({ query: definition.name, issue: error.message })),
    Effect.flatMap((encoded) =>
      Option.match(canonical(encoded), {
        onNone: () => Effect.fail(new InvalidQueryArgs({ query: definition.name, issue: "not JSON" })),
        onSome: (text) => Effect.succeed(DataKey.make(`${tagOf(definition.name)}:${text}`)),
      }),
    ),
  )

/** The synchronous adapter returns null if the arguments are invalid or encoding
 * suspends. entryKey exposes the full effectful contract. */
export const keyOf = (definition: Metadata, args: unknown): DataKey | null =>
  Exit.match(synchronousExit(entryKey(definition, args)), {
    onSuccess: (key): DataKey | null => key,
    onFailure: () => null,
  })
