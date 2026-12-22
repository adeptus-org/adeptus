import { Clock, Effect, MutableRef, Option, PubSub, Schedule } from "effect"
import { Scope } from "effect"
import type { CacheShape } from "./CachePort"
import { generation, IDLE_MILLIS } from "./CacheNoneSession"
import { publishExpiry } from "./Invalidation"
import type { ExpiryBatch } from "./CacheContract"

/**
 * The cache that keeps nothing. Every read loads (the loads in flight still share one
 * load per key). Local retention (`keep: false`) is independent of whether
 * the response allows the receiving cache or history to reuse it (`storable`).
 * It keeps only the logical revision and observations, never the value.
 * `set` and `update` change nothing.
 *
 * What it remembers is only what keeps reads correct and expiries reaching the screen,
 * and only while somebody uses it:
 * - the contract of a key's readers: two readers of one key with different schemas
 *   are refused, as a cache that keeps would refuse them;
 * - what each answer answers to (its tags) and was built from, so an expiry of a tag
 *   or of a key read to build it reaches a key a screen shows;
 * - when each load in flight began, and what was made old since, so a load made old
 *   while it ran loads again.
 * What nobody retains is forgotten when its last consumer goes, and otherwise once it
 * has not been used for a while.
 */
export const make: Effect.Effect<CacheShape, never, Scope.Scope> = /*#__PURE__*/ Effect.gen(function* () {
  const scope = yield* Scope.Scope
  const clock = yield* Clock.Clock
  const now = () => clock.currentTimeMillisUnsafe()
  const changed = yield* PubSub.unbounded<string>()
  const batches = yield* PubSub.unbounded<ExpiryBatch>()
  const identity = MutableRef.make("")
  const consumers = new Set<(key: string) => boolean>()
  const retained = (key: string) => [...consumers].some((holds) => holds(key))
  const open = () => {
    const owner = generation(now, retained, () => scope.state._tag !== "Closed" && MutableRef.get(state) === owner)
    return owner
  }
  const state = MutableRef.make(open())
  const current = () => MutableRef.get(state)
  const expire = (names: ReadonlyArray<string>) =>
    Effect.suspend(() => {
      const { hits, keys } = current().expire(names)
      return Effect.as(publishExpiry(batches, keys, "explicit", names), hits)
    })

  yield* Effect.forkScoped(
    Effect.schedule(
      Effect.sync(() => current().forget(true)),
      Schedule.spaced(IDLE_MILLIS),
    ),
  )

  return {
    current: () => current().session,
    claim: (name, owner) => Effect.suspend(() => current().claim(name, owner)),
    peek: () => Option.none(),
    knows: () => false,
    holds: () => Effect.succeed(false),
    snapshot: () => Option.none(),
    version: (key) => Effect.sync(() => current().version(key)),
    dependentsOf: (names) => Effect.sync(() => current().dependentsOf(names)),
    adopt: (...args) => Effect.suspend(() => current().adopt(...args)),
    reserve: (...args) => Effect.suspend(() => current().reserve(...args)),
    mutations: {
      set: () => Effect.succeed(false),
      update: () => Effect.succeed(false),
      expire: (names) => Effect.asSome(expire(names)),
    },
    set: () => Effect.void,
    update: () => Effect.void,
    invalidate: (key) => Effect.asVoid(expire([key])),
    expire,
    changes: PubSub.subscribe(changed),
    expirations: PubSub.subscribe(batches),
    retainWhile: (holds) =>
      Effect.asVoid(
        Effect.acquireRelease(
          Effect.sync(() => {
            consumers.add(holds)
          }),
          // Its consumer gone: what nobody else retains is forgotten now.
          () =>
            Effect.sync(() => {
              consumers.delete(holds)
              current().forget(false)
            }),
        ),
      ),
    rotate: (next) =>
      Effect.sync(() => {
        const moved = MutableRef.getAndSet(identity, next) !== next
        if (moved) MutableRef.set(state, open())
        return moved
      }),
  }
})
