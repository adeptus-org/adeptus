import { Data, Predicate } from "effect"
import type { CacheRead, ReadOptions, VersionToken } from "./CacheContract"

/**
 * A read's answer with the version it was given at.
 *
 * @since 0.2.0
 * @category Cache
 */
export type VersionedRead = CacheRead & { readonly version: string }

/** A revocation still needs its own version for snapshots and hydration. Its
 * predecessor travels only with the local read, including to joined readers. */
const replaced = Symbol("adeptus/cache/replaced")
export const revocation = ({ previous, token }: { readonly previous: VersionToken; readonly token: VersionToken }) => ({
  version: token,
  [replaced]: previous,
})

export const revokes = (read: VersionedRead, version: VersionToken) =>
  !read.storable && Predicate.hasProperty(read, replaced) && read[replaced] === version

/** What a cache says of a read before anything loads: its answer, to ask again
 * (with these options), or that the network must answer it.
 *
 * @since 0.2.0
 * @category Cache
 */
export type Lookup = Data.TaggedEnum<{
  Answered: { readonly read: VersionedRead }
  Again: { readonly options: ReadOptions }
  Network: {}
}>
export const Lookup = /*#__PURE__*/ Data.taggedEnum<Lookup>()
