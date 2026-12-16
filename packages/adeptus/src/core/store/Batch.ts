import { Context, Effect, type Result } from "effect"
import { constFalse } from "effect/Function"
import type { DataKey } from "../Ids"
import type { CacheSession, VersionedRead } from "../cache/Cache"
import type { LoadSession } from "../loads/Loads"

export interface Observation {
  readonly owner: object
  readonly failureOwner: object | undefined
  readonly check: Effect.Effect<boolean>
  readonly uncommitted: Set<Effect.Effect<boolean>>
  readonly result: Result.Result<VersionedRead, unknown>
  readonly readers: Set<DataKey | undefined>
}

interface Batch {
  readonly before: ReturnType<LoadSession["pending"]>
  readonly find: (session: CacheSession, key: DataKey) => Observation | undefined
  readonly remember: (session: CacheSession, key: DataKey, answer: Observation) => void
  readonly observe?: (input: Observation) => void
}

export const CurrentBatch = /*#__PURE__*/ Context.Reference<Batch | undefined>("adeptus/Store/Batch", {
  defaultValue: () => undefined,
})

/** Sharing a batch never implies forcing the other inputs of a projection. */
export const ForceInput = /*#__PURE__*/ Context.Reference<(key: DataKey) => boolean>("adeptus/Store/ForceInput", {
  defaultValue: () => constFalse,
})

/** Jobs in the same refresh can run in different scopes. Only those jobs
 * hold the batch. A rotation starts with no observations of the new session. */
export const batch = (session: LoadSession) => {
  const sessions = new WeakMap<CacheSession, Map<DataKey, Observation>>()
  return Effect.provideService(CurrentBatch, {
    before: session.pending(),
    find: (cache, key) => sessions.get(cache)?.get(key),
    remember: (cache, key, answer) => {
      const answers = sessions.get(cache) ?? new Map<DataKey, Observation>()
      answers.set(key, answer)
      sessions.set(cache, answers)
    },
  })
}
