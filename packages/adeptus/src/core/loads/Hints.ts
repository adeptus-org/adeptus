import { Effect, FiberHandle, Option, Queue, Semaphore, type Scope } from "effect"
import type { CacheShape } from "../cache/CachePort"
import { detached } from "../effect/services"
import { queryNameOfKey, queryNameOfTag } from "../query/Key"

// What a live feed says changed, while something still reads it. An expiry rejects
// every answer under way, so a feed faster than its reads would never show one. A
// hint waits instead for the work its expiry would undo, and then expires once.

/** The hints of one session, and the work they wait for. */
export interface Hints {
  /** Expires these keys and query families as soon as no answer under way would be lost.
   * Does not wait for that: a hint that has to wait is kept, once per key. */
  readonly refresh: (names: ReadonlyArray<string>, cache: CacheShape) => Effect.Effect<void>
  /** Forgets the hints an expiry of these names already answers. */
  readonly cover: (names: ReadonlyArray<string>) => void
  /** A key stays busy while this runs: from its read to the screen that shows it. */
  readonly holding: (key: string) => <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** A load under way took this input, while the scope lasts. */
  readonly observes: (load: string, input: string) => Effect.Effect<void, never, Scope.Scope>
  /** A load ended: what waited for it may go on. */
  readonly freed: () => void
}

const add = (counts: Map<string, number>, key: string, by: 1 | -1) => {
  const count = (counts.get(key) ?? 0) + by
  if (count > 0) counts.set(key, count)
  else counts.delete(key)
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* (
  loading: () => Iterable<string>,
): Effect.fn.Return<Hints, never, Scope.Scope> {
  const held = new Map<string, number>()
  const observed = new Map<string, Map<string, number>>()
  // In the order they came: a later hint never overtakes one it would delay.
  const pending = new Set<string>()
  const wake = yield* Queue.sliding<void>(1)
  const waiter = yield* FiberHandle.make<void>()
  const one = yield* Semaphore.make(1)

  const freed = () => {
    Queue.offerUnsafe(wake, undefined)
  }
  const busy = () => new Set([...loading(), ...held.keys()])

  /** Expires what can be expired now, in one batch. */
  const drain = (cache: CacheShape) =>
    one.withPermit(
      Effect.gen(function* () {
        const ready = new Set<string>()
        const waiting = new Set<string>()
        // A family that has to wait adds its members behind it, each to wait on its own.
        for (const name of pending) {
          const dependents = cache.dependentsOf ? yield* cache.dependentsOf([name]) : [name]
          const active = busy()
          const family = queryNameOfTag(name)
          const members = Option.match(family, {
            onNone: () => [],
            onSome: (query) =>
              [...new Set([...dependents, ...active])].filter((key) =>
                Option.exists(queryNameOfKey(key), (one) => one === query),
              ),
          })
          const affected = new Set([name, ...dependents, ...members])
          const blocked =
            [...affected].some((key) => active.has(key) || waiting.has(key)) ||
            [...observed.values()].some((inputs) => [...inputs.keys()].some((input) => affected.has(input)))
          if (!blocked) ready.add(name)
          else if (members.length > 0) {
            pending.delete(name)
            for (const member of members) pending.add(member)
          } else for (const key of affected) waiting.add(key)
        }
        // A write may have covered some of them meanwhile.
        const names = [...ready].filter((name) => pending.delete(name))
        if (names.length > 0) yield* cache.expire(names)
      }).pipe(Effect.uninterruptible),
    )

  const refresh: Hints["refresh"] = Effect.fnUntraced(function* (names, cache) {
    for (const name of names) pending.add(name)
    yield* drain(cache)
    if (pending.size === 0) return
    const wait = Effect.whileLoop({
      while: () => pending.size > 0,
      body: () => Effect.andThen(Queue.take(wake), drain(cache)),
      step: () => {},
    })
    yield* FiberHandle.run(waiter, detached(wait), { onlyIfMissing: true })
    // What it waited for may have ended before it began to listen.
    freed()
  })

  const cover = (names: ReadonlyArray<string>) => {
    for (const name of names) {
      pending.delete(name)
      const family = queryNameOfTag(name)
      if (Option.isNone(family)) continue
      for (const key of pending)
        if (Option.exists(queryNameOfKey(key), (one) => one === family.value)) pending.delete(key)
    }
  }

  const holding: Hints["holding"] = (key) => (work) =>
    Effect.acquireUseRelease(
      Effect.sync(() => add(held, key, 1)),
      () => work,
      () =>
        Effect.sync(() => {
          add(held, key, -1)
          freed()
        }),
    )

  const observes: Hints["observes"] = (load, input) =>
    Effect.asVoid(
      Effect.acquireRelease(
        Effect.sync(() => {
          const inputs = observed.get(load) ?? new Map<string, number>()
          observed.set(load, inputs)
          add(inputs, input, 1)
        }),
        () =>
          Effect.sync(() => {
            const inputs = observed.get(load)
            if (!inputs) return
            add(inputs, input, -1)
            if (inputs.size === 0) observed.delete(load)
            freed()
          }),
      ),
    )

  return { refresh, cover, holding, observes, freed }
})
