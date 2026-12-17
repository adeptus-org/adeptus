import type { DataKey } from "../../core/Ids"
import type { Effect } from "effect"
import type { CacheStorageError, CacheStorageShape } from "../../core/cache/CacheStorage"

// A capability of the atomic adapter. Plain text stores keep their original ABI.
export const transactions = Symbol("adeptus/cache/transactions")

export interface GraphChange {
  readonly partition: string
  readonly kind: "version" | "expiry"
  readonly name: string
  readonly proof?:
    | {
        readonly tags: ReadonlyArray<string>
        readonly reads: ReadonlyArray<readonly [string, string]>
      }
    | undefined
}

export interface Transactions {
  readonly nextMarker: (previous: string) => string
  readonly track: (change: GraphChange) => Effect.Effect<void>
  readonly run: <A>(
    prepare: Effect.Effect<A, CacheStorageError>,
    rejected: () => A,
    retry?: boolean,
    isOpen?: () => boolean,
  ) => Effect.Effect<A, CacheStorageError>
  readonly advance: (key: DataKey) => Effect.Effect<void>
  readonly afterCommit: (change: Effect.Effect<void>) => Effect.Effect<void>
}

export type Storage = CacheStorageShape & { readonly [transactions]?: Transactions }
