import { Data } from "effect"
import type { ReadOptions } from "../store/Service"
import type { CacheRead } from "../store/Service"

/** A read's answer with the version it was given at. */
export type VersionedRead = CacheRead & { readonly version: string }

/** What a cache says of a read before anything loads: its answer, to ask again
 * (with these options), or that the network must answer it. */
export type Lookup = Data.TaggedEnum<{
  Answered: { readonly read: VersionedRead }
  Again: { readonly options: ReadOptions }
  Network: {}
}>
export const Lookup = Data.taggedEnum<Lookup>()
