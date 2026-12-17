import type { Effect } from "effect"
import type { CacheStorageError, CacheStorageShape } from "../../core/cache/CacheStorage"

// A capability of the atomic adapter. Plain text stores keep their original ABI.
export const transactions = Symbol("adeptus/cache/transactions")

export interface Transactions {
  readonly run: <A>(
    prepare: Effect.Effect<A>,
    rejected: () => A,
    retry?: boolean,
    isOpen?: () => boolean,
  ) => Effect.Effect<A, CacheStorageError>
  readonly afterCommit: (change: Effect.Effect<void>) => Effect.Effect<void>
}

export type Storage = CacheStorageShape & { readonly [transactions]?: Transactions }
