import { Boolean as Bool, Context, Effect, HashMap, Layer, Option, PubSub, Ref, Scope } from "effect"
import * as KeyedLock from "../../core/loads/KeyedLock"
import * as CommitLock from "./CommitLock"
import { retainedInputs, visibleReads } from "./Dependencies"
import { readHeld } from "./Held"
import { SessionStorage } from "./Durable"
import { SessionInputs } from "./Inputs"
import { entryOf, noReads, withEntry } from "./State"
import type { Entry, Held, State } from "./State"

// One session's entries in memory: the state they are kept in, the clock they are
// timed by, who reads or uses each, the locks a write takes, and who is told of a change.

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const deps = yield* SessionInputs
  // What the storage says of a key's version: all these entries ask of it.
  const { version } = yield* SessionStorage
  const scope = yield* Scope.Scope
  const state = yield* Ref.make<State>({
    clock: 0,
    entries: HashMap.empty(),
    touched: HashMap.empty(),
    builtFrom: HashMap.empty(),
    queryFamilies: HashMap.empty(),
  })

  // The clock is the one the store was built with (a `TestClock` in tests): read
  // synchronously, since `peek` draws without running an Effect.
  const now = () => deps.clock.currentTimeMillisUnsafe()
  /** When each key was last used. */
  const access = new Map<string, number>()
  /** How many reads of each key are going on. */
  const readers = new Map<string, number>()
  /** Whether a consumer still shows a key. */
  const retained = (key: string) => [...deps.consumers].some((holds) => holds(key))
  /** What a key's value was built from: what a screen still shows of a `no-store`
   * answer's, or the graph's. */
  const readsOf = (s: State, key: string): ReadonlyMap<string, string> =>
    Bool.match(entryOf(s, key).onceVersion !== undefined, {
      onTrue: () => visibleReads(s, key, retainedInputs(s, retained)),
      onFalse: () => Option.getOrElse(HashMap.get(s.builtFrom, key), () => noReads),
    })
  const used = (name: string) => {
    access.set(name, now())
  }
  /** What a key's value was built from, as memory says now. */
  const builtFromOf = (name: string) => [...readsOf(Ref.getUnsafe(state), name).keys()]
  /** A held value as a read answers it now. */
  const answering = (name: string, held: Held) => readHeld(held, now(), builtFromOf(name))
  /** One reader more, or one less, of a key: counted while its read lasts. */
  const reading = (key: string, by: 1 | -1) =>
    Effect.sync(() => {
      const count = (readers.get(key) ?? 0) + by
      if (count > 0) readers.set(key, count)
      else readers.delete(key)
    })

  const locks = yield* KeyedLock.make
  // Different keys can commit together. Tag expiry takes exclusive access to the
  // commit phase so that even a new entry cannot slip into a batch midway.
  // A simple commit shares the commit phase. Checking dependencies or expiring holds
  // it alone, and goes before the commits that come after it asked.
  const commits = yield* CommitLock.make
  const exclusively = commits.exclusive
  const serially =
    (name: string, derived = false) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      locks.withLock(name)(
        Bool.match(derived, { onTrue: () => commits.exclusive(effect), onFalse: () => commits.shared(effect) }),
      )

  /** Memory, synchronously: for `peek` and `knows`, which are no Effects. */
  const peekEntry = (name: string): Entry => entryOf(Ref.getUnsafe(state), name)
  /** Memory, as an Effect: what everything else reads. */
  const entryNow = (name: string): Effect.Effect<Entry> => Effect.map(Ref.get(state), (s) => entryOf(s, name))
  /** Whether each read is still at the version it saw. */
  const readsCurrent = (reads: Iterable<readonly [string, string]>) =>
    Effect.map(
      Effect.findFirst(reads, ([name, expected]) => Effect.map(version(name), (current) => current !== expected)),
      Option.isNone,
    )
  /** Marks the load about to start for a key, and says where the clock stood: one step.
   * The clock moves one tick for it, so each load's tick is its own; a key touched
   * before it is touched at an earlier tick, one touched after it at a later one. */
  const markLoad = (name: string) =>
    Ref.modify(state, (s) => {
      const tick = s.clock + 1
      return [tick, { ...withEntry(s, name, (entry) => ({ ...entry, loadedFrom: tick })), clock: tick }] as const
    })
  /** Whether this session's store is still open. */
  const isOpen = () => scope.state._tag !== "Closed"
  /** Told only while this session's store is open: one that was rotated away says nothing. */
  const whileOpen = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.asVoid(Effect.when(effect, Effect.sync(isOpen)))
  const tell = (name: string) => whileOpen(PubSub.publish(deps.changed, name))

  return {
    state,
    now,
    access,
    readers,
    retained,
    readsOf,
    used,
    builtFromOf,
    answering,
    reading,
    locks,
    exclusively,
    serially,
    peekEntry,
    entryNow,
    readsCurrent,
    markLoad,
    isOpen,
    whileOpen,
    tell,
  }
})

export type Entries = Effect.Success<typeof make>

/** One session's entries in memory, as every other piece of it reads them. */
export class SessionEntries
  extends /*#__PURE__*/ Context.Service<SessionEntries, Entries>()("adeptus/cache/SessionEntries") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionEntries, make)
