import { Effect, Iterable, MutableHashMap, MutableHashSet, Option } from "effect"
import type { DataKey } from "../../Ids"
import { JournalWriter } from "../../journal/Writer"
import type { Batch } from "../../journal/Operations"
import { BeforeRefresh, Loads } from "../../loads/Loads"
import type { CacheRead } from "../../store/Store"
import type { LoadErrorData } from "../screen/State"

type Read = Effect.Effect<CacheRead, LoadErrorData>

/** The page, layouts and resource bindings of one refresh share the same read of a key.
 * Discard the answers with this refresh, including when its screen is replaced. */
export const make = Effect.gen(function*() {
  const loads = yield* Loads
  const { operations } = yield* JournalWriter
  return Effect.fnUntraced(function*(batch: Batch) {
    const before = Option.some(loads.current().pending())
    const during = yield* operations.refresh(batch)
    const answers = MutableHashMap.empty<DataKey, Read>()
    const superseded = MutableHashSet.empty<DataKey>()
    const first = Effect.fnUntraced(function*(key: DataKey, load: Read) {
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

export type RefreshRead = Effect.Success<ReturnType<Effect.Success<typeof make>>>
