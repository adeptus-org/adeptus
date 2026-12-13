import { remainingAt } from "../../core/store/Store"
import type { InitialDatum, ShippedEntry } from "../../core/ServerPayload"

/** Server-local clock readings. No absolute clock crosses the wire. */
export type PreparedEntry = ShippedEntry & { readonly at?: number }
export type PreparedDatum = InitialDatum & { readonly at?: number }

/** Only a zero freshness window with unlimited reuse is ambiguous: it could
 * have started at zero (no-cache) or elapsed before the response was sent. */
export const timingAt = (original: ShippedEntry["lifetime"], at: number, now: number): Pick<ShippedEntry, "lifetime" | "becameStale"> => {
  const lifetime = remainingAt(original, at, now)
  return original.freshFor > 0 && lifetime.freshFor === 0 && lifetime.usableFor === null
    ? { lifetime, becameStale: true }
    : { lifetime }
}

export const entryAt = ({ at, ...entry }: PreparedEntry, now: number): ShippedEntry => {
  if (at === undefined) return entry
  return { ...entry, ...timingAt(entry.lifetime, at, now) }
}

export const datumAt = ({ at, ...datum }: PreparedDatum, now: number): InitialDatum => {
  if (at === undefined || !datum.lifetime) return datum
  return { ...datum, ...timingAt(datum.lifetime, at, now) }
}
