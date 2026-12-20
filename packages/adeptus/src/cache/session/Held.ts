import { Option } from "effect"
import type { Landed } from "../../core/cache/CachePort"
import type { Lifetime } from "../../core/cache/CacheContract"
import type { Held } from "./State"

// A value held in memory as a read sees it, with the time it has left.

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
