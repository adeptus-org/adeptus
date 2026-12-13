import { Array as Arr, Boolean as Bool, Match, Option } from "effect"
import { shorterLifetime } from "../../core/query/Timing"
import type { LevelRead } from "../../core/router/reads/Shapes"
import { remainingAt } from "../../core/store/Store"
import type { InitialDatum, ShippedEntry } from "../../core/ServerPayload"

/** Server-local clock readings. No absolute clock crosses the wire. */
export type PreparedEntry = ShippedEntry & { readonly at?: number }
type Storable = Extract<InitialDatum, { readonly storable: true }>
export type PreparedDatum = (Storable & { readonly at: number }) | Exclude<InitialDatum, Storable>

/** Only a zero freshness window with unlimited reuse is ambiguous: it could
 * have started at zero (no-cache) or elapsed before the response was sent. */
export const timingAt = (original: ShippedEntry["lifetime"], at: number, now: number): Pick<ShippedEntry, "lifetime" | "becameStale"> => {
  const lifetime = remainingAt(original, at, now)
  return Bool.match(original.freshFor > 0 && lifetime.freshFor === 0 && lifetime.usableFor === null, {
    onTrue: () => ({ lifetime, becameStale: true }),
    onFalse: () => ({ lifetime }),
  })
}

/** One non-storable read rules out retaining the result for the whole group. */
export const prepareDatum = (
  datum: Pick<InitialDatum, "key" | "query" | "value">,
  readers: Arr.NonEmptyReadonlyArray<LevelRead>,
  now: number,
): PreparedDatum =>
  Bool.match(readers.every(read => read.storable), {
    onFalse: () => datum,
    onTrue: () => {
      const timings = readers.map(read => timingAt(read.lifetime, read.at, now))
      return {
        ...datum,
        storable: true as const,
        at: now,
        lifetime: timings.map(one => one.lifetime).reduce(shorterLifetime),
        ...(timings.some(one => one.becameStale) && { becameStale: true as const }),
      }
    },
  })

export const entryAt = ({ at, ...entry }: PreparedEntry, now: number): ShippedEntry =>
  Option.match(Option.fromUndefinedOr(at), {
    onNone: () => entry,
    onSome: start => ({ ...entry, ...timingAt(entry.lifetime, start, now) }),
  })

export const datumAt = (prepared: PreparedDatum, now: number): InitialDatum =>
  Match.value(prepared).pipe(
    Match.when({ storable: true }, ({ at, ...datum }) => ({ ...datum, ...timingAt(datum.lifetime, at, now) })),
    Match.orElse(datum => datum),
  )
