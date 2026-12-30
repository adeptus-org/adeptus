import {
  Boolean as Bool,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  MutableHashMap,
  MutableRef,
  Option,
  Schema,
} from "effect"
import { IncompatibleLoadFailure } from "../cache/CacheContract"
import type { LentLoad } from "../cache/CacheContract"
import type { Landed } from "../cache/CachePort"
import type { Intent } from "./Revalidation"
import { DataKey } from "../Ids"
import { Enclosing } from "./Execution"

/** How long a load runs before a new navigation to what it loads starts it again
 * instead of joining it, in milliseconds. */
export const RETRIED_LOAD_AGE = 10_000

/** A navigation's reads, and those of the loads it starts. It loads again what began
 * before `replaces` and only navigations wait for: opening a page again is how a person
 * retries a load that hangs. A preload is one too, and replaces nothing. */
export const Visit = /*#__PURE__*/ Context.Reference<{ readonly replaces: number } | undefined>("adeptus/Loads/Visit", {
  defaultValue: () => undefined,
})

/** A reader holds the producer it joined even after the key has changed hands. */
export interface Producer extends LentLoad {
  readonly intent: Intent
  readonly fiber: Fiber.Fiber<Landed, unknown>
  /** Whether a screen's read started it (`ForScreen`). */
  readonly forScreen: boolean
  /** Waits for its answer. The load the reader reads for (`Enclosing`), if any, is told by
   * `delivers` while the reader waits. */
  readonly await: (owner: Option.Option<object>) => Effect.Effect<Landed, unknown>
  /** Whether a reader inside that load waits for this one's answer now. */
  readonly delivers: (load: Fiber.Fiber<unknown, unknown>) => boolean
  /** Whether this visit loads its key again instead of joining it. */
  readonly yieldsTo: (visit: { readonly replaces: number } | undefined) => boolean
}

/** The load a reader joined was ended because the read that lent it its services
 * left with nobody waiting for it: the reader reads its key again. Never leaves the store. */
export class LoadAbandoned
  extends /*#__PURE__*/ Schema.TaggedError<LoadAbandoned>()("LoadAbandoned", { key: DataKey })
{
  override get message() {
    return `The load of ${this.key} ended when the read that started it left.`
  }
}

interface Active extends Producer {
  readonly replace: (next: Producer) => void
}

/** What becomes of a load its last reader stopped waiting for while it ran: `end`
 * ends it, unless a reader is waiting for it again by then. */
export type Abandon = (id: number, end: Effect.Effect<void>) => Effect.Effect<void>

/** Only the current producer is indexed. A replaced one points to its exact successor
 * until its last reader leaves, even if that successor has already finished. */
export const make = (accepting: () => boolean, abandon: Abandon, ended: () => void) => {
  const current = MutableHashMap.empty<DataKey, Active>()
  const get = (key: DataKey) => MutableHashMap.get(current, key)
  const forget = (key: DataKey, producer: Active) =>
    MutableHashMap.modifyAt(
      current,
      key,
      Option.filter((active) => active !== producer),
    )

  const install = (
    key: DataKey,
    fiber: Producer["fiber"],
    owner: Option.Option<object>,
    intent: Intent,
    at: number,
    forScreen: boolean,
    within?: Fiber.Fiber<unknown, unknown>,
  ): Producer => {
    const previous = get(key)
    const successor = MutableRef.make(Option.none<Producer>())
    // The readers awaiting it now, and whether it was ended for want of any.
    const waiting = MutableRef.make(0)
    // Those of them that no navigation made: a refresh behind the screen, a `get`.
    const holding = MutableRef.make(0)
    const abandoned = MutableRef.make(false)
    // The loads whose readers wait for it now, once for each such reader. The load its
    // starter reads for counts from the start, before this one can run and answer, until
    // a reader of that load begins to wait.
    const receivers = MutableRef.make<ReadonlyArray<Fiber.Fiber<unknown, unknown>>>([])
    const starting = MutableRef.make(within)
    const without =
      (load: Fiber.Fiber<unknown, unknown> | undefined) => (all: ReadonlyArray<Fiber.Fiber<unknown, unknown>>) => {
        const at = load ? all.indexOf(load) : -1
        return at < 0 ? all : [...all.slice(0, at), ...all.slice(at + 1)]
      }
    const settle =
      (reader: Option.Option<object>) =>
      (exit: Exit.Exit<Landed, unknown>): Effect.Effect<Landed, unknown> =>
        Bool.match(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause), {
          onTrue: () =>
            Option.match(Option.filter(MutableRef.get(successor), accepting), {
              onNone: () =>
                Bool.match(MutableRef.get(abandoned), {
                  onTrue: () => Effect.fail(new LoadAbandoned({ key })),
                  onFalse: () => exit,
                }),
              onSome: (next) => next.await(reader),
            }),
          onFalse: () =>
            Bool.match(
              Option.exists(reader, (expected) => !Option.exists(owner, (actual) => actual === expected)),
              {
                onTrue: () => Effect.catch(exit, () => Effect.die(new IncompatibleLoadFailure({ key }))),
                onFalse: () => exit,
              },
            ),
        })
    const producer: Active = {
      fiber,
      intent,
      forScreen,
      // A replacement inherits exactly the identity its waiting readers follow.
      execution: Option.isSome(previous) ? previous.value.execution : Symbol(),
      replace: (next) => {
        MutableRef.set(successor, Option.some(next))
        // Request interruption in the same step as publication. The session's
        // FiberSet still owns the old fiber until its finalizers finish.
        fiber.interruptUnsafe()
      },
      yieldsTo: (visit) => visit !== undefined && at < visit.replaces && MutableRef.get(holding) === 0,
      delivers: (load) => MutableRef.get(starting) === load || MutableRef.get(receivers).includes(load),
      await: (reader) =>
        Effect.acquireUseRelease(
          Effect.map(Effect.all([Visit, Enclosing]), ([visit, within]) => {
            const holds = visit ? 0 : 1
            MutableRef.update(waiting, (n) => n + 1)
            MutableRef.update(holding, (n) => n + holds)
            if (within) MutableRef.update(receivers, (all) => [...all, within])
            if (within === MutableRef.get(starting)) MutableRef.set(starting, undefined)
            return { holds, within }
          }),
          () => Fiber.await(fiber),
          // The last to stop waiting while it runs leaves it to `abandon`.
          ({ holds, within }) =>
            Effect.suspend(() => {
              MutableRef.update(holding, (n) => n - holds)
              MutableRef.update(receivers, without(within))
              return MutableRef.decrementAndGet(waiting) === 0 && fiber.pollUnsafe() === undefined
                ? abandon(fiber.id, producer.abandon)
                : Effect.void
            }),
        ).pipe(Effect.flatMap(settle(reader))),
      // Checked and ended in one step: no reader can begin to wait in between. One
      // that joined it and has not begun to wait yet reads its key again.
      abandon: Effect.sync(() => {
        if (MutableRef.get(waiting) > 0 || fiber.pollUnsafe() !== undefined) return
        MutableRef.set(abandoned, true)
        forget(key, producer)
        fiber.interruptUnsafe()
      }),
    }
    MutableHashMap.set(current, key, producer)
    fiber.addObserver(() => {
      forget(key, producer)
      ended()
    })
    // Interrupting the previous producer can itself start another read.
    if (Option.isSome(previous)) previous.value.replace(producer)
    return producer
  }

  return {
    get,
    install,
    has: (key: DataKey) => MutableHashMap.has(current, key),
    keys: () => MutableHashMap.keys(current),
  }
}
