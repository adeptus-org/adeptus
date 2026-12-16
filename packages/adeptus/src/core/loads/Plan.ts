import { Effect, Option } from "effect"
import type { DataKey } from "../Ids"
import type { VersionedRead } from "../cache/CacheLookup"
import type { ReadOptions, queryEvidence } from "../cache/CacheContract"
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
  readonly load: (signal: AbortSignal, force: boolean) => Effect.Effect<A, E, R>
  readonly claim: Effect.Effect<void>
  readonly evidence: Pick<ReadOptions, typeof queryEvidence | typeof cacheOwner | typeof cacheFailureOwner | "schema">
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
  Effect.andThen(
    plan.claim,
    store
      .read(plan.key, {
        ...plan.evidence,
        ...registration,
        load,
        force,
        staleMillis: plan.staleMillis,
        freshness: plan.freshness,
        tags: plan.tags,
      })
      .pipe(Effect.catch(plan.checkFailure)),
  )
