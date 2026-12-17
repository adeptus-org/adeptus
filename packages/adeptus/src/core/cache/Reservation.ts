import { Effect, Ref } from "effect"
import type { CacheHydration, Reservation } from "./CachePort"
import type { CacheStorageError } from "./CacheStorage"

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
