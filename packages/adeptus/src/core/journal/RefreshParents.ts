import { Array as Arr, HashMap, Option } from "effect"
import type { ExpiryBatch } from "../cache/CacheContract"
import type { ExpiredAt } from "../cache/Invalidation"
import type { Operation } from "./OperationContext"

export interface Expiration extends Pick<ExpiryBatch, "keys"> {
  readonly operation: Operation | undefined
  readonly expiredAt?: ExpiredAt | undefined
}
export type Batch = ReadonlyArray<Expiration>
export type Local = (operation: Operation | undefined) => Option.Option<Operation>

/** Coalesced saves share parents only on the exact keys they both expired.
 * Expirations can also name tags, so this index accepts unbranded names. */
export const parentsOf = (batch: Batch, local: Local) =>
  Arr.reduce(batch, HashMap.empty<string, Operation["parentIds"]>(), (parents, { keys, operation }) =>
    Option.match(local(operation), {
      onNone: () => parents,
      onSome: ({ operationId }) =>
        Arr.reduce(keys, parents, (index, key) =>
          HashMap.modifyAt(index, key, (ids) =>
            Option.some(
              Arr.union(
                Option.getOrElse(ids, () => []),
                [operationId],
              ),
            ),
          ),
        ),
    }),
  )
