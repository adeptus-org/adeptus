import { Boolean as Bool, Cause, Effect, Exit, Fiber, MutableHashMap, MutableRef, Option } from "effect"
import { constVoid } from "effect/Function"
import { IncompatibleLoadFailure } from "../cache/CacheContract"
import type { Landed } from "../cache/CachePort"
import type { DataKey } from "../Ids"

/** A reader holds the producer it joined even after the key has changed hands. */
export interface Producer {
  readonly fiber: Fiber.Fiber<Landed, unknown>
  readonly await: (owner: Option.Option<object>) => Effect.Effect<Landed, unknown>
}

interface Active extends Producer {
  readonly replace: (next: Producer) => void
}

/** What becomes of a load its last reader stopped waiting for while it ran: `orphaned`
 * says, when asked, whether it still has none. */
export type Abandon = (fiber: Producer["fiber"], orphaned: () => boolean) => Effect.Effect<void>

/** Only the current producer is indexed. A replaced one points to its exact successor
 * until its last reader leaves, even if that successor has already finished. */
export const make = (accepting: () => boolean, abandon: Abandon) => {
  const current = MutableHashMap.empty<DataKey, Active>()
  const get = (key: DataKey) => MutableHashMap.get(current, key)

  const install = (key: DataKey, fiber: Producer["fiber"], owner: Option.Option<object>): Producer => {
    const successor = MutableRef.make(Option.none<Producer>())
    // Who waits for it now: the last to stop waiting while it runs leaves it to `abandon`.
    const waiting = MutableRef.make(0)
    const leave = Effect.suspend(() =>
      Bool.match(MutableRef.decrementAndGet(waiting) === 0 && fiber.pollUnsafe() === undefined, {
        onTrue: () => abandon(fiber, () => MutableRef.get(waiting) === 0),
        onFalse: () => Effect.void,
      })
    )
    const awaited = Effect.acquireUseRelease(Effect.sync(() => MutableRef.incrementAndGet(waiting)), () => Fiber.await(fiber), () => leave)
    const producer: Active = {
      fiber,
      replace: (next) => {
        MutableRef.set(successor, Option.some(next))
        // Request interruption in the same step as publication. The session's
        // FiberSet still owns the old fiber until its finalizers finish.
        fiber.interruptUnsafe()
      },
      await: (reader) => Effect.flatMap(awaited, (exit) =>
        Bool.match(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause), {
          onTrue: () => Option.match(Option.filter(MutableRef.get(successor), accepting), {
            onNone: () => exit,
            onSome: (next) => next.await(reader),
          }),
          onFalse: () => Bool.match(Option.exists(reader, (expected) => !Option.exists(owner, (actual) => actual === expected)), {
            onTrue: () => Effect.catch(exit, () => Effect.die(new IncompatibleLoadFailure({ key }))),
            onFalse: () => exit,
          }),
        })),
    }
    const previous = get(key)
    MutableHashMap.set(current, key, producer)
    fiber.addObserver(() => {
      MutableHashMap.modifyAt(current, key, Option.filter((active) => active !== producer))
    })
    // Interrupting the previous producer can itself start another read.
    Option.match(previous, { onNone: constVoid, onSome: (active) => active.replace(producer) })
    return producer
  }

  return { get, install, has: (key: DataKey) => MutableHashMap.has(current, key) }
}
