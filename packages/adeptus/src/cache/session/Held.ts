import { Effect, Option, Schema } from "effect"
import { InvalidCacheWrite } from "../../core/cache/CacheKey"
import type { Landed } from "../../core/cache/CachePort"
import type { Codec, Lifetime } from "../../core/cache/CacheContract"
import type { Held } from "./State"

// A value held in memory as a read sees it: how long it has left, and whether it is of
// the type it is read with.

/** A time that ends, or None for ever. */
export const ending = (n: number): Option.Option<number> => Option.liftPredicate(n, Number.isFinite)

/** How long a held value is fresh, and usable, from `at`. */
export const remaining = (held: Held, at: number): Lifetime => ({
  freshFor: Math.max(0, held.freshUntil - at),
  usableFor: Option.getOrNull(Option.map(ending(held.usableUntil), (until) => Math.max(0, until - at))),
})

/** A held value as a read answers it: with the time it has left at `at`, and what it
 * was built from. */
export const readHeld = (held: Held, at: number, builtFrom: ReadonlyArray<string>): Landed => ({
  data: held.data,
  version: held.version,
  keep: true,
  storable: true,
  lifetime: remaining(held, at),
  at,
  builtFrom,
})

/** Whether a value is of a schema's type, where there is one to ask. */
export const fits = (schema: Option.Option<Codec>, data: unknown): Effect.Effect<boolean> =>
  Option.match(schema, {
    onNone: () => Effect.succeed(true),
    onSome: (schema) => Effect.isSuccess(Schema.decodeUnknownEffect(Schema.toType(schema))(data)),
  })

/** A value must fit the schema its key is read with, if it has one: a defect if not. */
export const fitting = (name: string, schema: Option.Option<Codec>, data: unknown): Effect.Effect<void> =>
  Option.match(schema, {
    onNone: () => Effect.void,
    onSome: (schema) =>
      Schema.decodeUnknownEffect(Schema.toType(schema))(data).pipe(
        Effect.catch((error) => Effect.die(new InvalidCacheWrite({ key: name, issue: error.message }))),
        Effect.asVoid,
      ),
  })
