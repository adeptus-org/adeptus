import type { State } from "./State"
import type { Ref } from "effect"
import { Context } from "effect"
import type { Clock, PubSub } from "effect"
import type { ExpiryBatch } from "../../core/cache/CacheContract"
import type { LoadSession } from "../../core/loads/Loads"

// What one session's cache is given by the store that opens it: the clock it is timed
// by, who still shows a key, who is told of a change and of an expiry, the loads
// in flight, and how long it keeps what nothing uses. Values, not pieces: the pieces
// read them from here.

/** How long a cache keeps an entry nothing uses, and what it lets go of then. */
export interface Retention {
  /** How long an entry nothing reads, loads, shows or was built from stays. */
  readonly idleMillis: number
  /** Whether a forgotten entry's value and version leave the storage too: for a
   * storage that is only memory, which nothing outlives. A storage of the platform
   * keeps them, for the next document. */
  readonly forgetsStored: boolean
}

export class SessionInputs
  extends /*#__PURE__*/ Context.Service<
    SessionInputs,
    {
      readonly state: Ref.Ref<State>
      readonly clock: Clock.Clock
      /** What the consumers of the cache still show: what keeps an entry. */
      readonly consumers: ReadonlySet<(key: string) => boolean>
      readonly changed: PubSub.PubSub<string>
      readonly batches: PubSub.PubSub<ExpiryBatch>
      /** The loads in flight of this session: what keeps an entry from being collected. */
      readonly loads: () => Pick<LoadSession, "loading" | "inFlight" | "pending" | "size">
      readonly retention: Retention
    }
  >()("adeptus/cache/SessionInputs") {}
