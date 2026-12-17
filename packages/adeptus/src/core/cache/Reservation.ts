import { queryNameOfKey, queryNameOfTag, tagOf } from "../query/Key"
import { Array as Arr, Effect, Ref } from "effect"
import type { CacheHydration, Observations, Reservation } from "./CachePort"
import type { CacheStorageError } from "./CacheStorage"

/** Snapshot the declaration before suspension. Terminal observations can
 * extend the reserved inputs, never replace them. */
export const observations = (known: Observations, extra?: Observations) => {
  const keys = [...(known.keys ?? []), ...(extra?.keys ?? [])]
  const queries = [
    ...new Set([...(known.queries ?? []), ...(extra?.queries ?? []), ...Arr.getSomes(keys.map(queryNameOfTag))]),
  ]
  // An exact input observes invalidateAll even before the first member
  // exists. Its siblings remain independent, so this is a tag, not a read.
  const families = Arr.getSomes(keys.map(queryNameOfKey)).map(tagOf)
  return {
    keys: [...new Set([...keys, ...queries.map(tagOf)])],
    tags: [...new Set([...(known.tags ?? []), ...(extra?.tags ?? []), ...families])],
    queries,
  }
}

/** One caller can start preparation. Closing the scope also fences an
 * already preparing caller at the backend's final submission check. */
export const singleUse = (acquire: Effect.Effect<void>, release: Effect.Effect<void>, current: () => boolean) =>
  Effect.gen(function* () {
    const state = yield* Ref.make<"open" | "preparing" | "closed">("open")
    const close = Effect.uninterruptible(
      Effect.flatMap(Ref.getAndSet(state, "closed"), (previous) => (previous === "closed" ? Effect.void : release)),
    )
    yield* Effect.acquireRelease(acquire, () => close)
    const active = () => current() && Ref.getUnsafe(state) !== "closed"
    const once = <A>(effect: Effect.Effect<A, CacheStorageError>, rejected: A) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.flatMap(
          Ref.modify(state, (status) =>
            status === "open" && current() ? ([true, "preparing"] as const) : ([false, status] as const),
          ),
          (won) => (won ? Effect.ensuring(restore(effect), close) : Effect.succeed(rejected)),
        ),
      )
    return { close, active, available: () => active() && Ref.getUnsafe(state) === "open", once }
  })

export const immediate =
  (reserve: CacheHydration["reserve"]): CacheHydration["adopt"] =>
  (key, data, options) =>
    Effect.scoped(
      Effect.flatMap(reserve(key, { keys: options.builtFrom, tags: options.tags }), (reservation: Reservation) =>
        reservation.adopt(data, options),
      ),
    ).pipe(
      Effect.map((decision) => decision === "Stored"),
      Effect.orElseSucceed(() => false),
    )
