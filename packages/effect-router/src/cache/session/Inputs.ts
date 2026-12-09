import { Context } from "effect"
import type { Clock, PubSub } from "effect"
import type { ExpiryBatch } from "../../core/cache/CacheContract"
import type { LoadSession } from "../../core/loads/Loads"

// What one session's cache is given by the store that opens it: the clock it is timed
// by, who still shows a key, who is told of a change and of an expiry, and the loads
// in flight. Values, not pieces: the pieces read them from here.

export class SessionInputs extends Context.Service<SessionInputs, {
  readonly clock: Clock.Clock
  /** What the consumers of the cache still show: what keeps an entry. */
  readonly consumers: ReadonlySet<(key: string) => boolean>
  readonly changed: PubSub.PubSub<string>
  readonly batches: PubSub.PubSub<ExpiryBatch>
  /** The loads in flight of this session: what keeps an entry from being collected. */
  readonly loads: () => Pick<LoadSession, "loading" | "size">
}>()("effect-router/cache/SessionInputs") {}
