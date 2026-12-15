import { Effect, Iterable, MutableHashMap, MutableHashSet, Option } from "effect"
import type { DataKey } from "../../Ids"
import { JournalWriter } from "../../journal/Writer"
import type { Batch } from "../../journal/Operations"
import { BeforeRefresh, Loads } from "../../loads/Loads"
import type { CacheRead } from "../../store/Store"
import type { LoadErrorData } from "../screen/State"

type Read = Effect.Effect<CacheRead, LoadErrorData>

/** One refresh's reads: each key read once, whoever of the screen reads it. */
export interface RefreshRead {
  /** The refresh's one read of a key: the first to ask starts it, the rest share it. */
  readonly read: (key: DataKey, load: Read) => Read
  /** Runs a read as part of this refresh's journal operation. */
  readonly during: (key: DataKey) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** Whether a newer refresh has not taken this key's answers from this one. */
  readonly current: (key: DataKey) => boolean
  /** Hands the keys it includes to a newer refresh: this one's answers for them are no
   * longer drawn. */
  readonly supersede: (includes: (key: DataKey) => boolean) => void
}
/** The page, layouts and resource bindings of one refresh share the same read of a key.
 * Discard the answers with this refresh, including when its screen is replaced. */
export const make = /*#__PURE__*/ Effect.gen(function* () {
  const loads = yield* Loads
  const { operations } = yield* JournalWriter
  return Effect.fnUntraced(function* (batch: Batch): Effect.fn.Return<RefreshRead> {
    const before = Option.some(loads.current().pending())
    const during = yield* operations.refresh(batch)
    const answers = MutableHashMap.empty<DataKey, Read>()
    const superseded = MutableHashSet.empty<DataKey>()
    const first = Effect.fnUntraced(function* (key: DataKey, load: Read) {
      const answer = yield* Effect.cached(Effect.provideService(load, BeforeRefresh, before))
      // Creating a memoized read may yield. Install just one winner before
      // either reader starts its producer.
      return yield* Option.getOrElse(MutableHashMap.get(answers, key), () => {
        MutableHashMap.set(answers, key, answer)
        return answer
      })
    })
    return {
      read: (key: DataKey, load: Read) =>
        Effect.suspend(() => Option.getOrElse(MutableHashMap.get(answers, key), () => first(key, load))),
      during,
      current: (key: DataKey) => !MutableHashSet.has(superseded, key),
      supersede: (includes: (key: DataKey) => boolean) => {
        for (const key of Iterable.filter(MutableHashMap.keys(answers), includes)) MutableHashSet.add(superseded, key)
      },
    }
  })
})
