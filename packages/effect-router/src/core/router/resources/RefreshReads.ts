import { Effect, Option } from "effect"
import { BeforeRefresh, Loads } from "../../loads/Loads"
import type { CacheRead } from "../../store/Store"
import type { LoadErrorData } from "../screen/State"

type Read = Effect.Effect<CacheRead, LoadErrorData>

/** The page, layouts and resource bindings of one refresh share the same read of a key.
 * Discard the answers with this refresh, including when its screen is replaced. */
export const make = Effect.map(Loads, (loads) => () => {
  const before = loads.current().pending()
  const answers = new Map<string, Read>()
  const superseded = new Set<string>()
  const read = Effect.fnUntraced(function*(key: string, load: Read) {
    const prior = answers.get(key)
    if (prior) return yield* prior
    const answer = yield* Effect.cached(Effect.provideService(load, BeforeRefresh, Option.some(before)))
    // Creating the memoized read may yield. Install just one winner before either
    // reader starts its producer.
    const winner = answers.get(key) ?? answer
    answers.set(key, winner)
    return yield* winner
  })
  return {
    read,
    current: (key: string) => !superseded.has(key),
    supersede: (includes: (key: string) => boolean) => {
      for (const key of answers.keys()) if (includes(key)) superseded.add(key)
    },
  }
})

export type RefreshRead = ReturnType<Effect.Success<typeof make>>
