import { Array as Arr, Context, Effect, Latch, RcMap, Ref, Scope, Semaphore, Tracer } from "effect"
import type { DataKey } from "../Ids"
import { inputNames } from "../cache/Coherence"
import { ExpiryOrigin } from "../cache/Invalidation"
import type { CacheShape } from "../cache/CachePort"
import { Current } from "../journal/OperationContext"

// What a live feed says changed, while something still reads it. An expiry rejects
// every answer under way, so a feed faster than its reads would never show one. A
// hint waits instead for the work its expiry would undo, and then expires once.

/** The hints of one session, and the work they wait for. */
export interface Hints {
  /** Expires these keys and query families as soon as no answer under way would be lost.
   * Does not wait for that: a hint that has to wait is kept, once per name. */
  readonly refresh: (names: ReadonlyArray<string>, cache: HintedCache) => Effect.Effect<void>
  /** Runs an expiry of these names, which answers the hints from before it if it matched
   * anything. A rejected one matches nothing, and leaves them. */
  readonly answeredBy: (
    names: ReadonlyArray<string>,
    expiry: Effect.Effect<ReadonlyArray<string>>,
  ) => Effect.Effect<ReadonlyArray<string>>
  /** While the scope lasts, an expiry that reaches this key would undo work. */
  readonly using: (key: DataKey) => Effect.Effect<void, never, Scope.Scope>
}

type HintedCache = Pick<CacheShape, "dependentsOf" | "expire">

/** A key or a query family to expire. Asked for again, it is another hint: an expiry
 * that began in between answers only the first. */
interface Hint {
  readonly name: string
  readonly cache: HintedCache
}

/** A hint, with every name its expiry reaches. */
interface Reach {
  readonly hint: Hint
  readonly names: ReadonlyArray<string>
}

/** One hint per name, the latest, in the place of the first. */
const record = (hints: ReadonlyArray<Hint>, hint: Hint): ReadonlyArray<Hint> =>
  hints.some(({ name }) => name === hint.name)
    ? hints.map((one) => (one.name === hint.name ? hint : one))
    : [...hints, hint]

const reachOf = ({ name, cache }: Hint) =>
  Effect.map(cache.dependentsOf?.([name]) ?? Effect.succeed([]), (dependents) => [name, ...dependents])

/** What a hint reaches. A family in use is asked for key by key, so that a slow read
 * never holds back its siblings. */
const reachesOf = Effect.fnUntraced(function* (hint: Hint, inUse: ReadonlySet<string>) {
  const names = yield* reachOf(hint)
  const whole: ReadonlyArray<Reach> = [{ hint, names }]
  const members = new Set([...names, ...inUse].filter((key) => inputNames(key)[1] === hint.name))
  if (members.size === 0 || ![...names, ...members].some((name) => inUse.has(name))) return whole
  return yield* Effect.forEach(members, (name) => {
    const member = { ...hint, name }
    return Effect.map(reachOf(member), (names): Reach => ({ hint: member, names }))
  })
})

/** What can expire now, in the order it was asked for: a later hint never overtakes one
 * it would delay. */
const readyOf = (reaches: ReadonlyArray<Reach>, inUse: ReadonlySet<string>) => {
  const blocked = new Set(inUse)
  return reaches.filter(({ names }) => {
    const ready = !names.some((name) => blocked.has(name))
    if (!ready) for (const name of names) blocked.add(name)
    return ready
  })
}

/** A hint can outlive whoever gave it, and one expiry can answer several: it belongs to
 * nobody's operation, write or trace. */
const unattributed = <A, E>(work: Effect.Effect<A, E>) =>
  Effect.updateContext(work, (context: Context.Context<never>) =>
    Context.omit(ExpiryOrigin, Current, Tracer.ParentSpan)(context),
  )

/** The hints of a session, for as long as the scope lasts. `loading` names the loads in
 * flight, and `ended` opens as one of them ends. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* (
  loading: () => Iterable<DataKey>,
  ended: Latch.Latch,
): Effect.fn.Return<Hints, never, Scope.Scope> {
  const scope = yield* Scope.Scope
  const pending = yield* Ref.make<ReadonlyArray<Hint>>([])
  const uses = yield* RcMap.make<DataKey, void, never, Scope.Scope>({
    lookup: () => Effect.acquireRelease(Effect.void, () => Latch.open(ended)),
  })
  const inUse = Effect.map(RcMap.keys(uses), (keys): ReadonlySet<string> => new Set([...loading(), ...keys]))
  const alone = yield* Semaphore.make(1)

  /** Expires what no work under way depends on any more, in one batch. */
  const settle = Effect.gen(function* () {
    // Taken out while it decides. A write in the meantime can only cost one read more.
    const hints = yield* Ref.getAndSet(pending, [])
    if (!Arr.isReadonlyArrayNonEmpty(hints)) return
    const using = yield* inUse
    const reaches = Arr.flatten(yield* Effect.forEach(hints, (hint) => reachesOf(hint, using)))
    const ready = readyOf(reaches, yield* inUse)
    const waiting = reaches.filter((reach) => !ready.includes(reach))
    yield* Ref.update(pending, (later) =>
      Arr.reduce([...waiting.map(({ hint }) => hint), ...later], Arr.empty<Hint>(), record),
    )
    if (ready.length > 0) yield* hints[0].cache.expire([...new Set(ready.map(({ hint }) => hint.name))])
  }).pipe(Effect.uninterruptible, alone.withPermits(1), unattributed)

  // Started by the first hint: most sessions, and every server request, have none.
  // Closed before it looks, so that work that ends meanwhile wakes it again.
  const listening = yield* Effect.cached(
    Latch.await(ended).pipe(
      Effect.andThen(Latch.close(ended)),
      Effect.andThen(settle),
      Effect.forever,
      Effect.forkIn(scope),
    ),
  )

  return {
    refresh: Effect.fnUntraced(function* (names, cache) {
      yield* Ref.update(pending, (hints) => Arr.reduce(names, hints, (all, name) => record(all, { name, cache })))
      yield* listening
      yield* settle
    }),
    answeredBy: Effect.fnUntraced(function* (names, expiry) {
      const before = yield* Ref.get(pending)
      const matched = yield* expiry
      const answered = (hint: Hint) =>
        before.includes(hint) && inputNames(hint.name).some((name) => names.includes(name))
      if (matched.length > 0) yield* Ref.update(pending, (hints) => hints.filter((hint) => !answered(hint)))
      return matched
    }),
    using: (key) => RcMap.get(uses, key),
  }
})
