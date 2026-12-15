import { Array as Arr, Boolean as Bool, Option } from "effect"
import { shorterLifetime } from "../../core/query/Timing"
import type { LevelRead } from "../../core/router/reads/Shapes"
import { remainingAt } from "../../core/store/Store"
import type { ShippedEntry } from "../../core/ServerPayload"

/** Read timestamps stay on the server. Only document emission may cross the wire. */
export type PreparedEntry = ShippedEntry & { readonly at?: number }

/** Only a zero freshness window with unlimited reuse is ambiguous: it could
 * have started at zero (no-cache) or elapsed before the response was sent. */
export const timingAt = (
  original: ShippedEntry["lifetime"],
  at: number,
  now: number,
): Pick<ShippedEntry, "lifetime" | "becameStale"> => {
  const lifetime = remainingAt(original, at, now)
  return Bool.match(original.freshFor > 0 && lifetime.freshFor === 0 && lifetime.usableFor === null, {
    onTrue: () => ({ lifetime, becameStale: true }),
    onFalse: () => ({ lifetime }),
  })
}

/** Align every reader to one instant before taking the shortest window. */
export const sharedTiming = (readers: Arr.NonEmptyReadonlyArray<LevelRead>, now: number) => {
  const timings = readers.map((read) => timingAt(read.lifetime, read.at, now))
  return {
    at: now,
    lifetime: timings.map((one) => one.lifetime).reduce(shorterLifetime),
    ...(timings.some((one) => one.becameStale) && { becameStale: true as const }),
  }
}

export const entryAt = ({ at, ...entry }: PreparedEntry, now: number): ShippedEntry =>
  Option.match(Option.fromUndefinedOr(at), {
    onNone: () => entry,
    onSome: (start) => ({ ...entry, ...timingAt(entry.lifetime, start, now) }),
  })
