import { Array as Arr, Boolean as Bool, Effect, HashMap, Match, Option, PubSub, Ref, Schema, Scope, TxReentrantLock } from "effect"
import type { Clock, Random } from "effect"
import type { KeyValueStore, Persistence } from "effect/persistence"
import { bindCacheKey, cacheOwner, contractMismatch, decodeBase, InvalidCacheWrite } from "../core/CacheKey"
import type { CacheKey } from "../core/CacheKey"
import * as KeyedLock from "../core/KeyedLock"
import { Lookup } from "../core/Cache"
import type { CacheSession, CacheShape } from "../core/Cache"
import type { LoadSession } from "../core/Loads"
import type { Freshness } from "../core/Freshness"
import { dependentsOf, familyDependents, retainedInputs, visibleReads } from "./Dependencies"
import * as Durable from "./Persistence"
import { expiryNames } from "./Persistence"
import { readInputs, spent } from "../core/store/Service"
import type { Codec, ExpiryBatch, Lifetime, ReadOptions } from "../core/store/Service"
import { entryOf, expiredEntry, heldOf, holding, noReads, staled, touchedAt, touchedSince, touching, withEntry, withReads } from "./State"
import type { Entry, Held, State } from "./State"

/** How many times a load made old in flight starts again before it settles for its answer. */
const MAX_RELOADS = 3

/** A time that ends, or None for ever. */
const ending = (n: number) => Option.liftPredicate(n, Number.isFinite)

interface Loaded {
  readonly [readInputs]?: ReadonlyArray<string>
  readonly data: unknown
  readonly keep: boolean
  readonly storable: boolean
  readonly version: string
  readonly lifetime: Lifetime
  readonly at: number
  readonly builtFrom: ReadonlyArray<string>
}

const remaining = (held: Held, at: number): Lifetime => ({
  freshFor: Math.max(0, held.freshUntil - at),
  usableFor: Option.getOrNull(Option.map(ending(held.usableUntil), (until) => Math.max(0, until - at))),
})

/** A held value as a read answers it: with the time it has left at `at`, and what it
 * was built from. */
const readHeld = (held: Held, at: number, builtFrom: ReadonlyArray<string>): Loaded => ({
  data: held.data, version: held.version, keep: true, storable: true, lifetime: remaining(held, at), at, builtFrom,
})


/** Whether a value is of a schema's type, where there is one to ask. */
const fits = (schema: Option.Option<Codec>, data: unknown): Effect.Effect<boolean> =>
  Option.match(schema, {
    onNone: () => Effect.succeed(true),
    onSome: (schema) => Effect.isSuccess(Schema.decodeUnknownEffect(Schema.toType(schema))(data)),
  })

/** A value must fit the schema its key is read with, if it has one: a defect if not. */
const fitting = (name: string, schema: Option.Option<Codec>, data: unknown): Effect.Effect<void> =>
  Option.match(schema, {
    onNone: () => Effect.void,
    onSome: (schema) => Schema.decodeUnknownEffect(Schema.toType(schema))(data).pipe(
      Effect.catch((error) => Effect.die(new InvalidCacheWrite({ key: name, issue: error.message }))),
      Effect.asVoid,
    ),
  })

interface Services {
  readonly clock: Clock.Clock
  readonly kvs: KeyValueStore.KeyValueStore
  readonly persistence: Persistence.Persistence["Service"]
  readonly random: Random.Random
  readonly consumers: ReadonlySet<(key: string) => boolean>
  readonly changed: PubSub.PubSub<string>
  readonly batches: PubSub.PubSub<ExpiryBatch>
  /** The loads in flight of this session: what keeps an entry from being collected. */
  readonly loads: () => Pick<LoadSession, "loading" | "size">
}
/** One session's cache: what a read goes through, what the app does to it, and what
 * a test may inspect of it (`dependencies`). */
export type Generation =
  & CacheSession
  & Omit<CacheShape, "current" | "rotate" | "changes" | "expirations" | "retainWhile">
  & {
    readonly dependencies: (key: string) => Effect.Effect<ReadonlyArray<string>>
    readonly dependOn: (key: string, reads: ReadonlyMap<string, string>) => Effect.Effect<void>
  }

/** Owns the mutable entries, locks and fibers of one session until its Scope closes. */
export const open = Effect.fnUntraced(function*(identity: string, { clock, kvs, persistence, random, consumers, changed, batches, loads }: Services): Effect.fn.Return<Generation, never, Scope.Scope> {
  const generationScope = yield* Scope.Scope
  const durable = yield* Durable.open(identity, kvs, persistence, random)
  const { version, nextVersion, setVersion, versionIs, epochsOf, fromStore, unstore } = durable
  const state = yield* Ref.make<State>({ clock: 0, entries: HashMap.empty(), touched: HashMap.empty(), builtFrom: HashMap.empty(), queryFamilies: HashMap.empty() })

  // The clock is the one the store was built with (a `TestClock` in tests): read
  // synchronously, since `peek` draws without running an Effect.
  const now = () => clock.currentTimeMillisUnsafe()
  const idleMillis = 5 * 60 * 1_000
  const access = new Map<string, number>()
  const readers = new Map<string, number>()
  const retained = (key: string) => [...consumers].some((holds) => holds(key))
  const readsOf = (s: State, key: string) =>
    entryOf(s, key).once ? visibleReads(s, key, retainedInputs(s, retained)) : Option.getOrElse(HashMap.get(s.builtFrom, key), () => noReads)
  const used = (name: string) => access.set(name, now())
  /** What a key's value was built from, as memory says now. */
  const builtFromOf = (name: string) => [...readsOf(Ref.getUnsafe(state), name).keys()]
  /** A held value as a read answers it now. */
  const answering = (name: string, held: Held) => readHeld(held, now(), builtFromOf(name))
  /** One reader more, or one less, of a key: counted while its read lasts. */
  const reading = (key: string, by: 1 | -1) => Effect.sync(() => {
    const count = (readers.get(key) ?? 0) + by
    Bool.match(count > 0, { onTrue: () => readers.set(key, count), onFalse: () => readers.delete(key) })
  })
  const locks = yield* KeyedLock.make
  // Different keys can commit together. Tag expiry takes exclusive access to the
  // commit phase so that even a new entry cannot slip into a batch midway.
  const commits = yield* TxReentrantLock.make()
  // A derived value validates several keys. No local write can slip between that
  // check and publishing its data and dependency revisions.
  const serially = (name: string, derived = false) => <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    locks.withLock(name)(derived ? TxReentrantLock.withWriteLock(commits, effect) : TxReentrantLock.withReadLock(commits, effect))
  const collect = Effect.gen(function*() {
    const at = now()
    // Where the clock stood before the checks below. They yield, so a read, a load or
    // a write may start after them: its clock is at least this one, and every touch
    // it may need (later than its start) is later than this, so it is kept.
    const watermark = (yield* Ref.get(state)).clock
    const busy = new Set(yield* locks.held)
    const canForgetTouches = readers.size === 0 && loads().size() === 0 && busy.size === 0
    // An entry stays while something of it is going on, it was used lately, or a
    // consumer still shows it.
    const stays = (key: string, active: ReadonlySet<string>) =>
      readers.has(key) || busy.has(key) || loads().loading(key) ||
      at - (access.get(key) ?? 0) < idleMillis || retained(key) || active.has(key)
    const kept = yield* Ref.updateAndGet(state, (s) => {
      const active = retainedInputs(s, retained)
      const live = new Set([...s.entries].filter(([key]) => stays(key, active)).map(([key]) => key))
      for (const key of live) {
        for (const dep of visibleReads(s, key, active).keys()) live.add(dep)
      }
      return {
        ...s,
        entries: HashMap.filter(s.entries, (_, key) => live.has(key)),
        queryFamilies: HashMap.filter(s.queryFamilies, (_, key) => active.has(key)),
        builtFrom: HashMap.filter(s.builtFrom, (_, key) => live.has(key) && (!entryOf(s, key).once || active.has(key))),
        touched: canForgetTouches ? HashMap.filter(s.touched, (at) => at > watermark) : s.touched,
      }
    })
    for (const key of [...access.keys()].filter((key) => !HashMap.has(kept.entries, key) && !busy.has(key))) access.delete(key)
  })
  yield* Effect.forkIn(Effect.forever(Effect.andThen(Effect.sleep(idleMillis), collect)), generationScope)

  /** Memory, synchronously: for `peek` and `knows`, which are no Effects. */
  const peekEntry = (name: string) => entryOf(Ref.getUnsafe(state), name)
  const readsCurrent = (reads: Iterable<readonly [string, string]>) =>
    Effect.map(Effect.findFirst(reads, ([name, expected]) => Effect.map(version(name), (current) => current !== expected)), Option.isNone)
  /** Memory, as an Effect: what everything else reads. */
  const entryNow = (name: string) => Effect.map(Ref.get(state), (s) => entryOf(s, name))
  /** Marks the load about to start for a key, and says where the clock stood: one step. */
  const markLoad = (name: string) =>
    Ref.modify(state, (s) => [s.clock, withEntry(s, name, (entry) => ({ ...entry, loadedFrom: s.clock }))] as const)
  /** Told only while this session's store is open: one that was rotated away says nothing. */
  const whileOpen = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.asVoid(Effect.when(effect, Effect.sync(() => generationScope.state._tag !== "Closed")))
  const tell = (name: string) => whileOpen(PubSub.publish(changed, name))

  // A child's own inputs belong to the version the parent saw. If a later
  // value replaced it, include the child but never follow the replacement.
  const inputsOf = Effect.fnUntraced(function*(reads: ReadonlyMap<string, string>) {
    const inputs = new Map(reads)
    const graph = (yield* Ref.get(state)).builtFrom
    for (const [key, expected] of inputs) {
      const children = HashMap.get(graph, key)
      if (Option.isNone(children) || (yield* version(key)) !== expected) continue
      for (const [child, revision] of children.value) if (!inputs.has(child)) inputs.set(child, revision)
    }
    return [...inputs.keys()]
  })

  /** A `no-store` answer's mark on its key: neither held nor stored, at a new version,
   * so no snapshot or copy taken before it is current any more. */
  const revoked = (name: string, reads = noReads, queries: ReadonlyArray<string> = []) => Effect.gen(function*() {
    const token = yield* nextVersion(name)
    yield* Effect.uninterruptible(Effect.gen(function*() {
      yield* setVersion(name, token)
      yield* unstore(name)
      yield* Ref.update(state, (s) => {
        // A navigation/visible screen owns these edges until it leaves. Neither
        // the response value nor its dependency graph is written to disk.
        const next = withReads(s, name, reads, queries)
        return touching(withEntry(next, name, (entry) => ({ ...entry, once: true, held: Option.none() })), [name])
      })
      yield* tell(name)
    }))
    return token
  })

  /** Writes a key's value: its version, memory and the storage, as one step. Gives
   * what is held of it. */
  const write = Effect.fn("Store.write")(function*(
    name: string, data: unknown, freshUntil: number, usableUntil: number,
    update: (entry: Entry) => Entry = (entry) => entry,
    reads: ReadonlyMap<string, string> = noReads,
  ) {
    used(name)
    const entry = update(yield* entryNow(name))
    const stamps = yield* epochsOf(expiryNames(name, entry.tags))
    const token = yield* nextVersion(name)
    // App codecs can suspend indefinitely. Run them before the first external
    // write, with the same JSON representation Persistence uses for this schema.
    const encoded = yield* Option.match(Option.filter(entry.schema, () => entry.storesValue), {
      onNone: () => Effect.succeedNone,
      onSome: (schema) => Effect.option(Schema.encodeUnknownEffect(Schema.toCodecJson(schema))(data)),
    })
    return yield* Effect.uninterruptible(Effect.gen(function*() {
      yield* setVersion(name, token)
      // Built from the entry as it is now, not as it was before the I/O above: what
      // is written outside the key's lock meanwhile (a load's `loadedFrom`, a read's
      // schema) stays. Tags change only under the lock, so they still are the ones
      // the stamps and the encoding were made for.
      const shown = yield* Ref.modify(state, (s) => {
        const live = update(entryOf(s, name))
        const held = heldOf(data, freshUntil, usableUntil, token, stamps)
        return [held, touching(withEntry(withReads(s, name, reads), name, () => holding(live, held)), [name])] as const
      })
      for (const value of Option.toArray(encoded)) {
        yield* durable.save(name, { value, freshUntil, usableUntil, version: token, epochs: stamps, tags: [...entry.tags],
          ...(reads.size ? { reads: [...reads] } : {}) })
      }
      yield* tell(name)
      return shown
    }))
  })

  /**
   * What becomes of a load's answer, under its key's lock: the first of these that
   * applies. None says to load again.
   *
   * 1. Written since the load started, and what was written is still usable: that
   *    write is the latest word, and this answer is dropped.
   * 2. `no-store`: the answer is for the read that asked and nobody after it.
   * 3. Made old while in flight (an `expire`): loaded again, a few times.
   * 4. Otherwise it is written, with the times its response allowed.
   */
  const commitLoad = Effect.fnUntraced(function*(
    name: string, options: ReadOptions, data: unknown, from: number, retries: number, reads: ReadonlyMap<string, string>, said: Option.Option<Freshness>,
  ): Effect.fn.Return<Option.Option<Loaded>> {
    const at = now()
    const contract = peekEntry(name)
    if (contract.owner !== undefined) {
      if (contract.owner !== (options[cacheOwner] ?? options.schema?.ast)) return yield* Effect.die(contractMismatch(name))
      yield* fitting(name, contract.schema, data)
    }
    const tags = options.tags?.(data) ?? []
    const current = yield* Ref.get(state)
    const entry = entryOf(current, name)
    const loadedEntry = (entry: Entry): Entry => ({
      ...entry,
      tags: new Set(tags),
      schema: Option.orElse(Option.fromNullishOr(options.schema), () => entry.schema),
    })
    const kept = (held: Held): Option.Option<Loaded> => Option.some(answering(name, held))
    const writtenSince = touchedSince(current, [name], from)
    const latest = Option.filter(entry.held, (held) => writtenSince && held.usableUntil > at)

    // no-store, whatever happened meanwhile: neither held nor stored, and never kept.
    // A value written since is the app's, and stays (the first case).
    const forThisReadOnly = () =>
      Effect.uninterruptible(Effect.gen(function*() {
        const inputs = yield* inputsOf(reads)
        const version = yield* revoked(name, reads)
        return Option.some<Loaded>({ data, keep: false, storable: false, version, lifetime: spent, at: now(), builtFrom: [...reads.keys()], [readInputs]: inputs })
      }))
    // Made old while in flight: the server changed after this load asked, so its
    // answer may not have the change. Whoever waits gets a load that starts now;
    // only a key made old again and again settles for the answer it has, and then
    // never as fresh.
    const madeOld = () => Bool.match(retries < MAX_RELOADS, {
      onTrue: () => Effect.succeedNone,
      onFalse: () => Effect.map(write(name, data, 0, 0, loadedEntry, reads), kept),
    })
    const written = () => {
      // Fresh for as long as the response said, or the read's own time where it said nothing.
      const freshUntil = at + Option.getOrElse(Option.flatMapNullishOr(said, (said) => said.freshFor), () => options.staleMillis)
      const usableUntil = Option.match(said, {
        onNone: () => Number.POSITIVE_INFINITY,
        onSome: (said) => freshUntil + said.staleFor,
      })
      return Effect.map(write(name, data, freshUntil, usableUntil, loadedEntry, reads), kept)
    }

    const outdatedReads = reads.size > 0 && !(yield* readsCurrent(reads))
    return yield* Option.match(latest, {
      onSome: (held) => Effect.succeed(kept(held)),
      onNone: () =>
        Match.value({
          noStore: Option.exists(said, (said) => !said.keep),
          old: outdatedReads || touchedSince(current, [name, ...tags], from),
        }).pipe(
          Match.when({ noStore: true }, () => outdatedReads && retries < MAX_RELOADS ? Effect.succeedNone : forThisReadOnly()),
          Match.when({ old: true }, madeOld),
          Match.orElse(written),
        ),
    })
  })

  /** What the storage kept, put in memory: only if memory still holds nothing and
   * nothing touched the key while the storage answered. A value written meanwhile
   * (a `set`) is newer than anything on disk. Gives what is shown of it. */
  const install = (name: string, options: ReadOptions, schema: Codec, saved: Durable.Timed, asked: number) => {
    const tags = new Set(saved.tags ?? options.tags?.(saved.value) ?? [])
    return serially(name, !!saved.reads?.length)(Effect.gen(function*() {
      // Recheck under the commit lock: a writer may have run after the disk read.
      if (!(yield* versionIs(name, Option.fromUndefinedOr(saved.version))) || !(yield* durable.storedReadsCurrent(saved.reads ?? []))) return Option.none<Held>()
      return yield* Ref.modify(state, (s) => {
        const entry = entryOf(s, name)
        const matches = entry.owner === undefined || entry.owner === (options[cacheOwner] ?? schema.ast)
        const free = matches && Option.isNone(entry.held) && !touchedSince(s, [name, ...tags], asked) && now() < saved.usableUntil
        const held = heldOf(saved.value, 0, saved.usableUntil, saved.version ?? "", saved.epochs ?? {})
        return Bool.match(free, {
          onFalse: () => [Option.none<Held>(), s] as const,
          onTrue: () => [Option.some(held), withEntry(withReads(s, name, new Map(saved.reads)), name, (entry) =>
            holding({ ...entry, tags, schema: Option.some(schema), storesValue: true }, held))] as const,
        })
      })
    }))
  }

  const checkContract = Effect.fnUntraced(function*(name: string, entry: Entry, owner: object, schema?: Codec) {
    if (entry.owner === owner) return
    if (entry.owner !== undefined || Option.exists(entry.schema, (registered) => registered.ast !== schema?.ast)) {
      return yield* Effect.die(contractMismatch(name))
    }
    if (Option.isSome(entry.held)) {
      if (!schema) return yield* Effect.die(contractMismatch(name))
      yield* fitting(name, Option.some(schema), entry.held.value.data)
    }
  })

  const claiming = (owner: object, schema?: Codec) => (entry: Entry): Entry => entry.owner === owner ? entry : ({
    ...entry, owner, schema: Option.orElse(Option.fromUndefinedOr(schema), () => entry.schema),
  })

  // A reader claims its contract before starting its load. A typed mutation checks
  // the same contract under the lock and publishes the claim together with its value.
  const bind = (name: string, owner: object, schema?: Codec) => Effect.suspend(() => {
    used(name)
    if (peekEntry(name).owner === owner) return Effect.void
    return serially(name)(Effect.gen(function*() {
      yield* checkContract(name, yield* entryNow(name), owner, schema)
      yield* Ref.update(state, (s) => withEntry(s, name, claiming(owner, schema)))
    }))
  })

  // Public low-level reads may use the same name. They cannot replace a private
  // loader's value or introduce a different value type under a shared contract.
  const checkReader = (name: string, options: ReadOptions) => Effect.suspend(() => {
    const owner = options[cacheOwner]
    if (owner !== undefined) return bind(name, owner, options.schema)
    const current = peekEntry(name)
    return current.owner === undefined || current.owner === options.schema?.ast
      ? Effect.void : Effect.die(contractMismatch(name))
  })

  /** A read, from the storage: what a reload, or another tab, left there. Drawn at
   * once, and stale: the caller loads it again behind it. */
  const fromStorage = (name: string, options: ReadOptions, schema: Codec): Effect.Effect<Lookup> =>
    Effect.gen(function*() {
      const asked = (yield* Ref.get(state)).clock
      const stored = yield* fromStore(name, schema, options.tags)
      const touched = touchedSince(yield* Ref.get(state), [name], asked)
      const usable = Option.filter(stored, (saved) => now() < saved.usableUntil)
      return yield* Bool.match(touched, {
        // Touched while the storage answered: read again, from memory.
        onTrue: () => Effect.succeed(Lookup.Again({ options })),
        onFalse: () => Option.match(usable, {
          onNone: () => Effect.succeed(Lookup.Network()),
          onSome: (saved) => Effect.map(install(name, options, schema, saved, asked), Option.match({
            onNone: () => Lookup.Again({ options }),
            onSome: (held) => Lookup.Answered({ read: { ...answering(name, held), source: "stored" } }),
          })),
        }),
      })
    })

  /** A read that memory does not answer: the storage is asked only for a key that is
   * read with a schema, holds nothing and is not loading; anything else loads. */
  const beyondMemory = (name: string, options: ReadOptions, schema: Option.Option<Codec>, held: Option.Option<Held>, loading: boolean): Effect.Effect<Lookup> =>
    Option.match(Option.filter(schema, () => !options.force && Option.isNone(held) && !loading), {
      onNone: () => Effect.succeed(Lookup.Network()),
      onSome: (schema) => fromStorage(name, options, schema),
    })

  /** What memory, or the storage, answers a read with, after its contract is claimed. */
  const lookup = Effect.fnUntraced(function*(name: string, options: ReadOptions, loading: boolean): Effect.fn.Return<Lookup, unknown> {
    used(name)
    yield* checkReader(name, options)
    yield* Effect.annotateCurrentSpan({ key: name, force: options.force })
    const schema = Option.fromNullishOr(options.schema)
    if (options.schema && !peekEntry(name).storesValue) {
      yield* Ref.update(state, (s) => withEntry(s, name, (entry) => ({
        ...entry, storesValue: true, schema: Option.orElse(entry.schema, () => schema),
      })))
    }
    const { held } = yield* entryNow(name)
    // A key is shared by routes, and held as one of them read it: what memory holds is
    // this read's only if it is of this read's type. Another type is loaded again.
    const mine = yield* Option.match(held, { onNone: () => Effect.succeed(true), onSome: (held) => fits(schema, held.data) })
    const changed = Option.getOrUndefined(held) !== Option.getOrUndefined(peekEntry(name).held)
    const at = now()
    // Fresh, and usable, until those times, not at them: an answer that is stale at once
    // (no-cache) is asked for again on every read, the same millisecond included.
    const usable = Option.filter(held, (held) => !options.force && at < held.usableUntil)
    return yield* Match.value({ changed, another: !mine && !options.force }).pipe(
      // Changed while it was checked: read again.
      Match.when({ changed: true }, () => Effect.succeed(Lookup.Again({ options }))),
      Match.when({ another: true }, () => Effect.succeed(Lookup.Again({ options: { ...options, force: true } }))),
      Match.orElse(() => Option.match(usable, {
        onSome: (held) => Effect.succeed(Lookup.Answered({ read: {
          ...readHeld(held, at, builtFromOf(name)),
          source: Bool.match(at >= held.freshUntil, { onTrue: () => "stale-cache" as const, onFalse: () => "cache" as const }),
        } })),
        onNone: () => beyondMemory(name, options, schema, held, loading),
      })),
    )
  })

  // One write of a key at a time: an update reads, works out and writes its value
  // (the version, memory, the storage) as one step, so two at once both count. A
  // key's lock lives while some write holds it or waits for it, and goes after.
  const setValue = Effect.fn("Store.set")(function*<A>(key: CacheKey<A>, data: A) {
    const name = key.name
    const entry = yield* entryNow(name)
    const claim = claiming(key[cacheOwner], key.schema)
    yield* checkContract(name, entry, key[cacheOwner], key.schema)
    yield* fitting(name, claim(entry).schema, data)
    const at = now()
    const held = entry.held
    // As fresh, and as usable, as what it replaces was; over nothing, stale at once.
    const freshUntil = Option.match(held, { onNone: () => at, onSome: (held) => Math.max(at, held.freshUntil) })
    const usableUntil = Option.match(held, { onNone: () => Number.POSITIVE_INFINITY, onSome: (held) => held.usableUntil })
    yield* write(name, data, freshUntil, usableUntil, claim)
  })

  // Explicit expiry also restarts a load in flight. A dependent's obsolete
  // value expires, but its current load validates its own dependency revisions.
  const expire = (names: ReadonlyArray<string>, cause: ExpiryBatch["cause"]) => TxReentrantLock.withWriteLock(commits, Effect.gen(function*() {
    const wanted = new Set(names)
    const matching = (s: State) => [...s.entries]
      .filter(([key, entry]) => [...expiryNames(key, entry.tags)].some((dep) => wanted.has(dep)))
      .map(([key]) => key)
    const current = yield* Ref.get(state)
    const direct = new Set([...wanted, ...matching(current)])
    // All of these keys will receive new versions. Retire transitive dependents
    // in the same batch, including those whose value is on disk.
    const active = retainedInputs(current, retained)
    const keys = dependentsOf(current, [...direct, ...familyDependents(current, direct, active, true)], active)
    const markers = yield* Effect.forEach(wanted, (name) => Effect.map(durable.nextEpoch(name), (v) => [name, v] as const))
    const revisions = yield* Effect.forEach(keys, (name) => Effect.map(nextVersion(name), (v) => [name, v] as const))
    return yield* Effect.uninterruptible(Effect.gen(function*() {
      yield* Effect.forEach(markers, ([name, revision]) =>
        durable.setEpoch(name, revision), { discard: true })
      yield* Effect.forEach(revisions, ([name, revision]) => Effect.andThen(setVersion(name, revision), unstore(name)), { discard: true })
      // A load can start during the storage I/O. Mark it too before releasing
      // the commit lock; its answer must observe this expiry.
      const hit = yield* Ref.modify(state, (s) => {
        const hits = matching(s)
        const affected = new Set([...keys, ...hits])
        const next = cause === "explicit" ? touching(s, [...wanted, ...hits]) : s
        const forgotten = { ...next, builtFrom: HashMap.removeMany(s.builtFrom, affected), queryFamilies: HashMap.removeMany(s.queryFamilies, affected) }
        return [hits, Arr.reduce([...affected].filter((key) => HashMap.has(s.entries, key)), forgotten, (next, name) => withEntry(next, name, expiredEntry))] as const
      })
      // What was asked for too, held or not: what was built from it must hear. In one
      // batch: who follows them hears what one expiry made old together.
      const affectedKeys = [...new Set([...hit, ...keys])]
      yield* whileOpen(PubSub.publish(batches, { keys: affectedKeys, cause }))
      return hit
    }))
  }).pipe(Effect.withSpan("Store.expire")))

  // Complete invalidation before a writer acknowledges its change. Subscribers
  // can redraw asynchronously, while a following get/peek already sees it.
  const reconcile = (names: ReadonlyArray<string>) => Effect.suspend(() => {
    const before = Ref.getUnsafe(state)
    if (!HashMap.size(before.queryFamilies) && ![...before.builtFrom].some(([, reads]) => names.some((name) => reads.has(name)))) return Effect.void
    return TxReentrantLock.withWriteLock(commits, Effect.gen(function*() {
      const current = yield* Ref.get(state)
      const versions = new Map(yield* Effect.forEach(names, (name) => Effect.map(version(name), (v) => [name, v] as const)))
      const active = retainedInputs(current, retained)
      const obsolete = [...current.builtFrom].filter(([key]) => [...visibleReads(current, key, active)].some(([dep, v]) =>
        versions.has(dep) && versions.get(dep) !== v)).map(([key]) => key)
      const affected = [...obsolete, ...familyDependents(current, names, active, false)]
      if (affected.length) yield* expire(affected, "dependency")
    }))
  })
  // Run after releasing the key's lock, including when a writer is interrupted
  // after its first external write. Independent keys can still commit together.
  const mutating = (name: string, derived = false) => <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      let changed = false
      const operation = serially(name, derived)(Effect.suspend(() => {
        const before = Ref.getUnsafe(state)
        return Effect.ensuring(effect, Effect.sync(() => {
          changed = touchedAt(before, name) !== touchedAt(Ref.getUnsafe(state), name)
        }))
      }))
      return Effect.ensuring(operation, Effect.suspend(() => changed ? reconcile([name]) : Effect.void))
    })

  const shippedReads = (keys: ReadonlyArray<string>) =>
    Effect.map(Effect.forEach(keys, (dep) => Effect.map(version(dep), (revision) => [dep, revision] as const)), (reads) => new Map(reads))

  const shape = {
    [bindCacheKey]: bind,
    lookup,
    begin: markLoad,
    joinable: (name) => {
      const current = Ref.getUnsafe(state)
      return entryOf(current, name).loadedFrom >= touchedAt(current, name)
    },
    commit: (name, options, landing) =>
      Effect.andThen(
        fitting(name, Option.fromNullishOr(options.schema), landing.data),
        mutating(name, landing.reads.size > 0)(commitLoad(name, options, landing.data, landing.from, landing.retries, landing.reads, landing.said)),
      ),
    reading,
    peek: (name) => {
      const held = peekEntry(name).held
      for (const _ of Option.toArray(held)) used(name)
      const at = now()
      return Option.map(
        Option.filter(held, (held) => at < held.usableUntil),
        (held) => ({ data: held.data, stale: at >= held.freshUntil, lifetime: remaining(held, at) }),
      )
    },
    knows: (name) => peekEntry(name).known,
    holds: Effect.fn("Store.holds")(function*(name: string, schema?: Codec) {
      const asked = Option.fromNullishOr(schema)
      const held = (yield* entryNow(name)).held
      return yield* Option.match(held, {
        onSome: (held) => Effect.map(fits(asked, held.data), (mine) => mine && now() < held.usableUntil),
        onNone: () => Option.match(asked, {
          onNone: () => Effect.succeed(false),
          onSome: (schema) => Effect.map(fromStore(name, schema), (stored) => Option.exists(stored, (saved) => now() < saved.usableUntil)),
        }),
      })
    }),
    snapshot: (name, data) => {
      const entry = peekEntry(name)
      return Option.map(
        Option.filter(entry.held, (held) => Object.is(data, held.data) && now() < held.usableUntil),
        (held) => ({ version: held.version, usableUntil: Option.getOrNull(ending(held.usableUntil)), epochs: held.epochs }),
      )
    },
    adopt: (name, data, options) =>
      mutating(name, !!options.builtFrom?.length)(Effect.gen(function*() {
        // Only over the version asked for, where one is: another was written since.
        if (!(yield* versionIs(name, Option.fromUndefinedOr(options.ifVersion)))) return false
        const entry = yield* entryNow(name)
        if (entry.owner !== undefined && (Option.isNone(entry.schema) || (options.schema && options.schema.ast !== entry.owner))) {
          return yield* Effect.die(contractMismatch(name))
        }
        const schema = Option.orElse(entry.schema, () => Option.fromUndefinedOr(options.schema))
        yield* fitting(name, schema, data)
        const at = Math.min(now(), options.receivedAt ?? Number.POSITIVE_INFINITY)
        const { freshFor, usableFor } = options.lifetime
        const usableUntil = Option.match(Option.fromNullOr(usableFor), {
          onNone: () => Number.POSITIVE_INFINITY,
          onSome: (usableFor) => at + usableFor,
        })
        const reads = yield* shippedReads(options.builtFrom ?? [])
        yield* write(name, data, at + freshFor, usableUntil, (current) => ({
          ...current,
          schema,
          storesValue: current.storesValue || options.schema !== undefined,
          tags: new Set(options.tags ?? current.tags),
        }), reads)
        return true
      }).pipe(Effect.withSpan("Store.adopt", { attributes: { key: name } }))),
    revoke: (name, ifVersion, observed = {}) =>
      mutating(name, !!observed.keys?.length || !!observed.queries?.length)(Effect.gen(function*() {
        const open = generationScope.state._tag !== "Closed"
        const wanted = open && (yield* versionIs(name, Option.some(ifVersion)))
        if (wanted) yield* revoked(name, yield* shippedReads(observed.keys ?? []), observed.queries)
        return wanted
      }).pipe(Effect.withSpan("Store.revoke", { attributes: { key: name } }))),
    set: (key, data) => mutating(key.name)(setValue(key, data)),
    update: <A>(key: CacheKey<A>, change: (data: A) => A) =>
      mutating(key.name)(Effect.gen(function*() {
        const entry = yield* entryNow(key.name)
        const owner = key[cacheOwner]
        yield* checkContract(key.name, entry, owner, key.schema)
        for (const held of Option.toArray(entry.held)) {
          const claim = claiming(owner, key.schema)
          const base = yield* key[decodeBase](owner, held.data)
          const next = change(base)
          yield* fitting(key.name, claim(entry).schema, next)
          yield* write(key.name, next, held.freshUntil, held.usableUntil, claim, readsOf(yield* Ref.get(state), key.name))
        }
      })).pipe(Effect.withSpan("Store.update", { attributes: { key: key.name } })),
    invalidate: (name) => serially(name)(Ref.update(state, (s) => touching(withEntry(s, name, staled), [name]))),
    version,
    expire: (names) => expire(names, "explicit"),
    dependencies: (name) => Effect.map(Ref.get(state), (s) =>
      [...readsOf(s, name).keys()]),
    dependOn: (name, reads) => TxReentrantLock.withWriteLock(commits, Effect.gen(function*() {
      yield* Ref.update(state, (s) => withReads(s, name, reads))
      if (!(yield* readsCurrent(reads))) yield* expire([name], "dependency")
    })),
  } satisfies Generation

  return shape
})
