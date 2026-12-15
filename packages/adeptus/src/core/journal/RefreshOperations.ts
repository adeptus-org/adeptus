import { Effect, HashMap, Option, SynchronizedRef } from "effect"
import type { DataKey } from "../Ids"
import { Active, Current, within, type Operation, type Within } from "./OperationContext"
import { parentsOf, type Batch, type Local } from "./RefreshParents"

export type During = (key: DataKey) => Within

/** Capture the owner once per refresh. Jobs may start later in another fiber. */
export const makeRefresh = (local: Local, create: (parents: Operation["parentIds"]) => Effect.Effect<Operation>) =>
  Effect.fnUntraced(function* (batch: Batch) {
    const owner = Option.flatMap(yield* Current, (active) => local(active.operation))
    const fallback = Option.toArray(Option.map(owner, (op) => op.operationId))
    const parents = parentsOf(batch, local)
    const reads = yield* SynchronizedRef.make(HashMap.empty<DataKey, Operation>())

    // Only ID allocation is serialized. The load and delivery run outside the
    // critical section. Describing a job never reserves an ID.
    const reserve = (key: DataKey) =>
      SynchronizedRef.modifyEffect(reads, (index) =>
        Option.match(HashMap.get(index, key), {
          onSome: (operation) => Effect.succeed([operation, index] as const),
          onNone: () =>
            Effect.map(
              create(Option.getOrElse(HashMap.get(parents, key), () => fallback)),
              (operation) => [operation, HashMap.set(index, key, operation)] as const,
            ),
        }),
      )

    const during: During = (key) => (work) =>
      Effect.flatMap(reserve(key), (operation) => within(Active.RefreshRead({ operation, key }))(work))
    return during
  })
