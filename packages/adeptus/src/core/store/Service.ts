import { Context, Effect } from "effect"
import type { DataKey } from "../Ids"
import type { VersionedRead } from "../cache/CacheLookup"
import type { ReadOptions } from "../cache/CacheContract"
import type { CacheShape } from "../cache/CachePort"
import type { Loads } from "../loads/Loads"


/** What the store does: its cache's port, read through the loads in flight. */
export interface StoreOperations extends Omit<CacheShape, "current" | "rotate"> {
  /** What is held, or loads it, once for all who ask at the same time. Fails with
   * the load's own error; a defect stays a defect. Its error is `unknown` and not the
   * `E` of the `load` given: a load is shared, so a reader may be handed the failure
   * of the load another reader of the key started, which is typed by that reader's. */
  readonly read: (key: DataKey, options: ReadOptions) => Effect.Effect<VersionedRead, unknown>
  /** Ends every load in flight, and waits for each to end, its finalizers included:
   * again, until none is left, also one a load's finalizer started as it ended. The
   * store stays as it was otherwise: what it holds, and later reads, which load again.
   * What a server's request does before it releases the services those loads used,
   * while those services and the store are still there for their own finalizers. */
  readonly interruptLoads: Effect.Effect<void>
  /** Moves the store to another session: every load under way is interrupted (its
   * answer, however late, is never written), and its cache moves too (`Cache.rotate`).
   * To the session it already follows, it does nothing. */
  readonly rotate: (identity: string) => Effect.Effect<void>
  /** The cache and the loads in flight it is made of (`Store.over`): what a program
   * that reads through it provides beside it (`Store.provide`). */
  readonly ports: { readonly cache: CacheShape; readonly loads: Loads["Service"] }
}

/**
 * The store, as an Effect service: a `Cache` read through the loads in flight
 * (`Loads`), one per key, shared by every reader of it. The tag declares what it
 * does, and `StoreShape` is derived from it. Its Layers say where it keeps what it
 * holds.
 *
 * @since 0.1.0
 * @category Cache
 */
export class Store extends /*#__PURE__*/ Context.Service<Store, StoreOperations>()("adeptus/Store") {}

/** What the store does: the service's own shape, derived from its tag.
 *
 * @since 0.1.0
 * @category Cache
 */
export type StoreShape = Store["Service"]

