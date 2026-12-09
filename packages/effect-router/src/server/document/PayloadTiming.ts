import { remainingAt } from "../../core/store/Store"
import type { InitialDatum, ShippedEntry } from "../../core/ServerPayload"

/** Server-local clock readings. Only the remaining duration crosses the wire. */
export type PreparedEntry = ShippedEntry & { readonly at?: number }
export type PreparedDatum = InitialDatum & { readonly at?: number }

export const entryAt = ({ at, ...entry }: PreparedEntry, now: number): ShippedEntry => {
  if (at === undefined) return entry
  return { ...entry, lifetime: remainingAt(entry.lifetime, at, now) }
}

export const datumAt = ({ at, ...datum }: PreparedDatum, now: number): InitialDatum => {
  if (at === undefined || !datum.lifetime) return datum
  return { ...datum, lifetime: remainingAt(datum.lifetime, at, now) }
}
