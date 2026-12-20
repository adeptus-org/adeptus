import { Effect, type Option } from "effect"
import { observeFailure } from "../query/Timing"
import type { DataKey } from "../Ids"
import type { VersionedRead } from "../cache/CacheLookup"
import { queryTags, type ReadOptions } from "../cache/CacheContract"
import { cacheOwner, cacheFailureOwner } from "../cache/CacheKey"
import type { StoreShape } from "../store/Store"
import type { Freshness } from "../cache/Freshness"

/** A prepared read. The producer chooses identity and retention; the caller
 * supplies the scope, cancellation signal and services for one attempt. */
export interface LoadPlan<A = unknown, E = unknown, R = unknown> {
  readonly key: DataKey
  readonly staleMillis: number
  readonly tags: (data: unknown) => ReadonlyArray<string>
  readonly freshness: () => Option.Option<Freshness>
  readonly load: (signal: AbortSignal) => Effect.Effect<A, E, R>
  readonly claim: Effect.Effect<void>
  readonly declaredTags?: () => ReadonlyArray<string>
  readonly evidence: Pick<ReadOptions, typeof cacheOwner | typeof cacheFailureOwner | "schema" | "onLoad" | "onJoin">
  readonly checkFailure: (error: unknown) => Effect.Effect<never, E>
}

/** Claim before joining, validate a failure under the receiving reader's
 * contract even when somebody else produced it. */
export const readPlan = <E>(
  store: StoreShape,
  plan: LoadPlan<unknown, E>,
  load: Effect.Effect<unknown, unknown>,
  force: boolean,
  registration: Pick<ReadOptions, "onLoad"> = {},
): Effect.Effect<VersionedRead, E> =>
  Effect.gen(function* () {
    yield* plan.claim
    // Argument tags belong to the read. Resolve them once, after the key
    // has passed validation and before either lookup or production.
    const declared = plan.declaredTags?.()
    return yield* store
      .read(plan.key, {
        ...plan.evidence,
        ...registration,
        [queryTags]: declared,
        load,
        force,
        staleMillis: plan.staleMillis,
        freshness: plan.freshness,
        tags: declared ? () => declared : plan.tags,
      })
      .pipe(
        Effect.onError((cause) => observeFailure(plan.key, declared ?? [], cause)),
        Effect.catch(plan.checkFailure),
      )
  })
