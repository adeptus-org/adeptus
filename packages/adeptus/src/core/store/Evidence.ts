import { Option } from "effect"
import type { DataKey } from "../Ids"
import type { CacheRead } from "../cache/CacheContract"
import { executionOf } from "../loads/Execution"
import type { StoreShape } from "./Service"

/** A local acceptance, independent of which screen may use it. A retained
 * write has a revision. One-shot answers share only the producer's identity. */
export interface Evidence {
  readonly delivery: "direct" | "retained"
  readonly id: string | symbol
  readonly current: () => boolean
  readonly execution: symbol | undefined
}

/** Pin the same session as the read. A direct result can still be delivered
 * after its reuse window closes, provided nothing revoked or replaced it. */
export const pinRead = (store: StoreShape, key: DataKey) => {
  const session = store.ports.cache.current()
  return (answer: CacheRead, producer: symbol | undefined): Evidence => {
    const { version, keep } = answer
    return {
      delivery: "direct",
      id: (keep ? version : producer) ?? Symbol(),
      current: () => version === undefined || (session.isCurrent?.(key, version) ?? true),
      execution: keep ? Option.getOrUndefined(Option.map(store.peek(key), executionOf)) : producer,
    }
  }
}

/** A notification can only offer a copy that's still available for reuse.
 * Compare revisions as well as values, including an equal-value Store.set. */
export const heldEvidence = (store: StoreShape, key: DataKey, held: { readonly data: unknown }): Evidence => {
  const version = Option.getOrUndefined(store.snapshot(key, held.data))?.version
  return {
    delivery: "retained",
    id: version ?? Symbol(),
    execution: executionOf(held),
    current: () =>
      Option.exists(
        store.peek(key),
        (next) =>
          Object.is(next.data, held.data) && Option.getOrUndefined(store.snapshot(key, next.data))?.version === version,
      ),
  }
}
