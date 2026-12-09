import { Array as Arr, Boolean as Bool, Cause, Deferred, Effect, Exit, Fiber, FiberMap, HashMap, Match, MutableRef, Option, PubSub, Ref, Schema, Scope, TxReentrantLock } from "effect"
import type { Clock, Random } from "effect"
import type { KeyValueStore, Persistence } from "effect/persistence"
import { bindCacheKey, cacheFailureOwner, cacheOwner, contractMismatch, decodeBase, InvalidCacheWrite } from "../CacheKey"
import type { CacheKey } from "../CacheKey"
import * as KeyedLock from "../KeyedLock"
import { LoadAttempt } from "./LoadAttempt"
import type { Report } from "./LoadAttempt"
import type { Freshness } from "../Freshness"
import { dependentsOf, familyDependents, retainedInputs, visibleReads } from "./Dependencies"
import * as Durable from "./Persistence"
import { expiryNames } from "./Persistence"
import { IncompatibleLoadFailure, readInputs } from "./Service"
import type { CacheRead, Codec, ExpiryBatch, Lifetime, PatchOperation, PatchRequest, ReadOptions, StoreShape } from "./Service"
import { PatchId, compose, entryOf, expiredEntry, heldOf, holding, noReads, repatched, settleSpan, settling, staled, touchedAt, touchedSince, touching, withEntry, withReads } from "./State"
import type { Entry, Held, Patch, State } from "./State"

const isRawPatch = <A>(request: PatchRequest<A>): request is [string, (data: unknown) => unknown] => typeof request[0] === "string"

/** How many times a load made old in flight starts again before it settles for its answer. */
const MAX_RELOADS = 3

/** A time that ends, or None for ever. */
const ending = (n: number) => Option.liftPredicate(n, Number.isFinite)

interface Loaded {
  readonly [readInputs]?: ReadonlyArray<string>
  readonly data: unknown
  readonly keep: boolean
  readonly version: string
}
const readHeld = (held: Held): Loaded => ({
  data: held.data, version: held.projection ?? held.version, keep: held.projection === undefined,
})
type VersionedRead = CacheRead & { readonly version: string }

const remaining = (held: Held, at: number): Lifetime => ({
  freshFor: Math.max(0, held.freshUntil - at),
  usableFor: Option.getOrNull(Option.map(ending(held.usableUntil), (until) => until - at)),
})

/** No version written yet, or the one the snapshot was taken at. */
const isLatest = (current: string, snapshot: string) => current === "" || current === snapshot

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
  readonly expired: PubSub.PubSub<string>
  readonly batches: PubSub.PubSub<ExpiryBatch>
  readonly patches: MutableRef.MutableRef<number>
}
type Generation = Omit<StoreShape, "rotate" | "changes" | "expirations" | "retainWhile"> & Required<Pick<StoreShape, "inspect">>

/** Owns the mutable entries, locks and fibers of one session until its Scope closes. */
export const open = Effect.fnUntraced(function*(identity: string, { clock, kvs, persistence, random, consumers, changed, expired, batches, patches }: Services): Effect.fn.Return<Generation, never, Scope.Scope> {
  const generationScope = yield* Scope.Scope
  const durable = yield* Durable.open(identity, kvs, persistence, random)
  const { version, nextVersion, setVersion, versionIs, epochsOf, currentEpochs, fromStore, unstore } = durable
  const loads = yield* FiberMap.make<string, Loaded, unknown>()
  const failureOwners = new WeakMap<Fiber.Fiber<Loaded, unknown>, object>()
  // Every load still running, also one another load of its key replaced, which the
  // map no longer names but may still be running its finalizers.
  const running = new Set<Fiber.Fiber<Loaded, unknown>>()
  // While loads are being ended (`interruptLoads`), one that starts then, a load's
  // finalizer reading another key, say, is ended too, at once: else the finalizer
  // that waits for it would wait for ever, and the load ending with it.
  const endingLoads = MutableRef.make(0)
  /** Starts the load of a key, telling the read that started it and keeping it
   * among those running, all at once: nothing can come between. */
  const started = (name: string, options: ReadOptions) => Effect.uninterruptible(Effect.gen(function*() {
    const registered = yield* Deferred.make<void>()
    const from = yield* markLoad(name)
    // The loader can wake another fiber as its very first instruction. Publish
    // ownership before running user code, so that fiber can already interrupt it.
    const fiber = yield* FiberMap.run(loads, name, Effect.andThen(Deferred.await(registered), load(name, options, from)))
    if (options[cacheFailureOwner]) failureOwners.set(fiber, options[cacheFailureOwner])
    running.add(fiber)
    fiber.addObserver(() => running.delete(fiber))
    options.onLoad?.(fiber)
    if (MutableRef.get(endingLoads) > 0) yield* Effect.forkDetach(Fiber.interrupt(fiber))
    yield* Deferred.succeed(registered, undefined)
    return fiber
  }))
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
    const canForgetTouches = readers.size === 0 && (yield* FiberMap.size(loads)) === 0 && busy.size === 0
    // An entry stays while something of it is going on, it was used lately, or a
    // consumer still shows it.
    const stays = (entry: Entry, key: string, active: ReadonlySet<string>) =>
      entry.patches.length > 0 || readers.has(key) || busy.has(key) || FiberMap.hasUnsafe(loads, key) ||
      at - (access.get(key) ?? 0) < idleMillis || retained(key) || active.has(key)
    const kept = yield* Ref.updateAndGet(state, (s) => {
      const active = retainedInputs(s, retained)
      const live = new Set([...s.entries].filter(([key, entry]) => stays(entry, key, active)).map(([key]) => key))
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
  const readVersion = (name: string) => {
    const projected = Option.getOrUndefined(peekEntry(name).held)?.projection
    return projected === undefined ? version(name) : Effect.succeed(projected)
  }
  const readsCurrent = (reads: Iterable<readonly [string, string]>) =>
    Effect.map(Effect.findFirst(reads, ([name, expected]) => Effect.map(readVersion(name), (current) => current !== expected)), Option.isNone)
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
      if (Option.isNone(children) || (yield* readVersion(key)) !== expected) continue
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
        return touching(withEntry(next, name, (entry) => ({ ...entry, once: true, held: Option.none(), patches: [] })), [name])
      })
      yield* tell(name)
    }))
    return token
  })

  /** Writes a key's value: its version, memory and the storage, as one step. Gives
   * what is shown of it, with the pending changes over it. */
  const write = Effect.fn("Store.write")(function*(
    name: string, base: unknown, freshUntil: number, usableUntil: number,
    update: (entry: Entry) => Entry = (entry) => entry,
    projected?: { readonly data: unknown },
    reads: ReadonlyMap<string, string> = noReads,
  ) {
    used(name)
    const entry = update(yield* entryNow(name))
    // A patch or its schema may fail or suspend. Finish its projection before
    // publishing a new version, in memory or in persistent storage.
    const projection = projected ? projected.data : yield* compose(entry.patches, base)
    const stamps = yield* epochsOf(expiryNames(name, entry.tags))
    const token = yield* nextVersion(name)
    // App codecs can suspend indefinitely. Run them before the first external
    // write, with the same JSON representation Persistence uses for this schema.
    const encoded = yield* Option.match(Option.filter(entry.schema, () => entry.storesValue), {
      onNone: () => Effect.succeedNone,
      onSome: (schema) => Effect.option(Schema.encodeUnknownEffect(Schema.toCodecJson(schema))(base)),
    })
    return yield* Effect.uninterruptible(Effect.gen(function*() {
      yield* setVersion(name, token)
      // Built from the entry as it is now, not as it was before the I/O above: what
      // is written outside the key's lock meanwhile (a load's `loadedFrom`, a read's
      // schema) stays. Tags and patches change only under the lock, so they still
      // are the ones the stamps and the encoding were made for.
      const shown = yield* Ref.modify(state, (s) => {
        const live = update(entryOf(s, name))
        const committed = heldOf(base, projection, freshUntil, usableUntil, token, stamps)
        const held = live.patches.length ? { ...committed, projection: token } : committed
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
   * 4. A change of the app's is pending over the key: the answer is not written.
   * 5. Otherwise it is written, with the times its response allowed.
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
    const kept = (held: Held): Option.Option<Loaded> => Option.some(readHeld(held))
    const writtenSince = touchedSince(current, [name], from)
    const latest = Option.filter(entry.held, (held) => writtenSince && held.usableUntil > at)

    // no-store, whatever happened meanwhile: neither held nor stored, and never kept.
    // A value written since is the app's, and stays (the first case).
    const forThisReadOnly = () =>
      Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
        const result = yield* Effect.exit(restore(compose(entry.patches, data)))
        const inputs = yield* inputsOf(reads)
        const version = yield* revoked(name, Exit.isSuccess(result) ? reads : noReads)
        return Option.some<Loaded>({ data: yield* result, keep: false, version, [readInputs]: inputs })
      }))
    // Made old while in flight: the server changed after this load asked, so its
    // answer may not have the change. Whoever waits gets a load that starts now;
    // only a key made old again and again settles for the answer it has, and then
    // never as fresh.
    const madeOld = () => Bool.match(retries < MAX_RELOADS, {
      onTrue: () => Effect.succeedNone,
      onFalse: () => Effect.map(write(name, data, 0, 0, loadedEntry, undefined, reads), kept),
    })
    // A change of the app's is pending over the key: the server may have made it
    // already, and this answer would then carry it under the patch that shows it,
    // counting it twice. The value shown stays, made stale, and the action's own
    // refresh loads it once the change is kept.
    const underPatch = (held: Held) => Effect.as(Ref.update(state, (s) => withEntry(s, name, staled)), kept(held))
    const written = () => {
      // Fresh for as long as the response said, or the read's own time where it said nothing.
      const freshUntil = at + Option.getOrElse(Option.flatMapNullishOr(said, (said) => said.freshFor), () => options.staleMillis)
      const usableUntil = Option.match(said, {
        onNone: () => Number.POSITIVE_INFINITY,
        onSome: (said) => freshUntil + said.staleFor,
      })
      return Effect.map(write(name, data, freshUntil, usableUntil, loadedEntry, undefined, reads), kept)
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
          Match.orElse(() =>
            Option.match(Option.filter(entry.held, () => entry.patches.length > 0), { onSome: underPatch, onNone: written })
          ),
        ),
    })
  })

  /** One load of a key, in the cache's own `FiberMap`: it outlives its readers. What
   * it brings is written only if its key and its tags were left alone meanwhile. */
  const loadFrom = (name: string, options: ReadOptions, from: number, retries: number): Effect.Effect<Loaded, unknown> =>
    Effect.gen(function*() {
      let report: Report | undefined
      const data = yield* Effect.provideService(options.load, LoadAttempt, { key: name, complete: (completed) => { report = completed } })
      yield* fitting(name, Option.fromNullishOr(options.schema), data)
      const reads = report?.reads ?? noReads
      const said = (report?.freshness ?? options.freshness)?.() ?? Option.none()
      const taken = yield* mutating(name, reads.size > 0)(commitLoad(name, options, data, from, retries, reads, said))
      return yield* Option.match(taken, {
        onSome: (loaded) => Effect.succeed(loaded),
        onNone: () => Effect.flatMap(markLoad(name), (from) => loadFrom(name, options, from, retries + 1)),
      })
    })
  const load = Effect.fn("Store.load")((name: string, options: ReadOptions, from: number) => loadFrom(name, options, from, 0))

  /** Waits for the load of a key. One replaced by a forced read is followed to the
   * load that replaced it. */
  const awaitLoad = (name: string, fiber: Fiber.Fiber<Loaded, unknown>, reader: ReadOptions): Effect.Effect<Loaded, unknown> =>
    Effect.flatMap(Fiber.await(fiber), (exit) =>
      Bool.match(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause), {
        onFalse: () => reader[cacheFailureOwner] && failureOwners.get(fiber) !== reader[cacheFailureOwner]
          ? Effect.catch(exit, () => Effect.die(new IncompatibleLoadFailure({ key: name })))
          : exit,
        onTrue: () => Effect.flatMap(FiberMap.get(loads, name), (next) =>
          Option.match(Option.filter(next, (other) => other !== fiber), {
            onNone: () => exit,
            onSome: (other) => awaitLoad(name, other, reader),
          })),
      }))

  /** A read, from the network: the load of its key, joined or started. */
  const fromNetwork = (name: string, options: ReadOptions, schema: Option.Option<Codec>): Effect.Effect<VersionedRead, unknown> =>
    Effect.gen(function*() {
      // A forced read joins a load that started after the key was last written; any
      // other read joins whatever load is in flight.
      const running = yield* FiberMap.get(loads, name)
      const current = yield* Ref.get(state)
      const joined = Option.filter(running, () => !options.force || entryOf(current, name).loadedFrom >= touchedAt(current, name))
      const fiber = yield* Option.match(joined, {
        onSome: (fiber) => Effect.succeed(fiber),
        onNone: () => started(name, options),
      })
      const result = yield* awaitLoad(name, fiber, options)
      // The load is shared: its answer may be of another read's type.
      const misfit = yield* Option.match(schema, {
        onNone: () => Effect.succeedNone,
        onSome: (schema) => Effect.option(Effect.flip(Schema.decodeUnknownEffect(Schema.toType(schema))(result.data))),
      })
      return yield* Option.match(misfit, {
        onNone: () => Effect.succeed<VersionedRead>({ ...result, source: "network" }),
        onSome: (issue) => Bool.match(peekEntry(name).patches.length > 0, {
          // While a patch is live, reloading cannot replace its projected value.
          onTrue: () => Effect.die(new InvalidCacheWrite({ key: name, issue: issue.message })),
          onFalse: () => read(name, { ...options, force: true }),
        }),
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
        // Patches belong to a held base and are retired together with it.
        const held = heldOf(saved.value, saved.value, 0, saved.usableUntil, saved.version ?? "", saved.epochs ?? {})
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
    if (entry.owner !== undefined || entry.patches.length > 0 || Option.exists(entry.schema, (registered) => registered.ast !== schema?.ast)) {
      return yield* Effect.die(contractMismatch(name))
    }
    if (Option.isSome(entry.held)) {
      if (!schema) return yield* Effect.die(contractMismatch(name))
      yield* fitting(name, Option.some(schema), entry.held.value.base)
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
  const fromStorage = (name: string, options: ReadOptions, schema: Codec): Effect.Effect<VersionedRead, unknown> =>
    Effect.gen(function*() {
      const asked = (yield* Ref.get(state)).clock
      const stored = yield* fromStore(name, schema, options.tags)
      const touched = touchedSince(yield* Ref.get(state), [name], asked)
      const usable = Option.filter(stored, (saved) => now() < saved.usableUntil)
      return yield* Bool.match(touched, {
        // Touched while the storage answered: read again, from memory.
        onTrue: () => read(name, options),
        onFalse: () => Option.match(usable, {
          onNone: () => fromNetwork(name, options, Option.some(schema)),
          onSome: (saved) => Effect.flatMap(install(name, options, schema, saved, asked), Option.match({
            onNone: () => read(name, options),
            onSome: ({ data, version }) => Effect.succeed<VersionedRead>({ data, version, source: "stored", keep: true }),
          })),
        }),
      })
    })

  /** A read that memory does not answer: the storage is asked only for a key that is
   * read with a schema, holds nothing and is not loading; anything else loads. */
  const beyondMemory = (name: string, options: ReadOptions, schema: Option.Option<Codec>, held: Option.Option<Held>): Effect.Effect<VersionedRead, unknown> =>
    Effect.gen(function*() {
      const asks = !options.force && Option.isNone(held) && !(yield* FiberMap.has(loads, name))
      return yield* Option.match(Option.filter(schema, () => asks), {
        onNone: () => fromNetwork(name, options, schema),
        onSome: (schema) => fromStorage(name, options, schema),
      })
    })

  const read = Effect.fn("Store.read")(function*(name: string, options: ReadOptions): Effect.fn.Return<VersionedRead, unknown> {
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
      Match.when({ changed: true }, () => read(name, options)),
      Match.when({ another: true }, () => read(name, { ...options, force: true })),
      Match.orElse(() => Option.match(usable, {
        onSome: (held) => Effect.succeed<VersionedRead>({
          ...readHeld(held),
          source: Bool.match(at >= held.freshUntil, { onTrue: () => "stale-cache", onFalse: () => "cache" }),
        }),
        onNone: () => beyondMemory(name, options, schema, held),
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

  const settlePatch = (name: string, id: PatchId, how: "keep" | "unpatch") => mutating(name)(Effect.gen(function*() {
    const entry = yield* entryNow(name)
    const patched = Option.filter(entry.held, () => entry.patches.some((patch) => patch.id === id))
    for (const held of Option.toArray(patched)) {
      let base = held.base
      let data = base
      let writeBase = how === "keep"
      let dropped = false
      const pending: Array<Patch> = []
      // A rollback changes the input of later patches. Replay them in order and
      // validate each result before another patch can consume it. Only a confirmed
      // prefix becomes durable; a later confirmation waits for preceding runs.
      for (const patch of settling[how](entry.patches, id)) {
        const next = yield* Effect.exit(patch.change(data))
        if (Exit.isFailure(next)) {
          if (Cause.hasInterrupts(next.cause)) return yield* Effect.failCause(next.cause)
          // This projection is no longer valid over the restored base. Retire it,
          // preserve the remaining runs, and let a fresh load reconcile the data.
          dropped = true
          yield* Effect.logWarning(`An optimistic change to ${name} could not be reapplied.`, next.cause)
          continue
        }
        data = next.value
        if (patch.confirmed && pending.length === 0) {
          base = data
          writeBase = true
        } else {
          pending.push(patch)
        }
      }
      if (writeBase || dropped) {
        yield* write(name, base, dropped ? 0 : held.freshUntil, held.usableUntil,
          (current) => ({ ...current, patches: pending }), { data }, readsOf(yield* Ref.get(state), name))
      } else {
        const revision = pending.length ? yield* nextVersion(name) : undefined
        yield* Effect.uninterruptible(Effect.andThen(
          Ref.update(state, (s) => withEntry(s, name, (current) => repatched(current, pending, data, revision))), tell(name),
        ))
      }
    }
  }).pipe(Effect.withSpan(settleSpan[how])))

  const endAll: Effect.Effect<void> = Effect.suspend(() =>
    Bool.match(running.size === 0, {
      onTrue: () => Effect.void,
      onFalse: () => Effect.andThen(Fiber.interruptAll([...running]), endAll),
    }))
  const interruptLoads = Effect.acquireUseRelease(
    Effect.sync(() => MutableRef.update(endingLoads, (n) => n + 1)),
    () => endAll,
    () => Effect.sync(() => MutableRef.update(endingLoads, (n) => n - 1)),
  )

  const addPatch = (name: string, owner: object | undefined, change: Patch["change"]) => mutating(name)(Effect.gen(function*() {
    const entry = yield* entryNow(name)
    if (owner !== entry.owner) return yield* Effect.die(contractMismatch(name))
    if (Option.isNone(entry.held)) return Option.none<PatchId>()
    // Check each intermediate result, including when a pending patch is replayed
    // after a base write, rollback, or an earlier confirmation.
    const validated = (data: unknown) => Effect.tap(change(data), (next) => fitting(name, entry.schema, next))
    const data = yield* validated(entry.held.value.data)
    const id = PatchId.make(MutableRef.incrementAndGet(patches))
    const patch: Patch = { id, change: validated, confirmed: false }
    const revision = yield* nextVersion(name)
    yield* Effect.uninterruptible(Effect.andThen(
      Ref.update(state, (s) => withEntry(s, name, (live) => repatched(live, [...live.patches, patch], data, revision))), tell(name),
    ))
    return Option.some(id)
  })).pipe(Effect.withSpan("Store.patch", { attributes: { key: name } }))

  const patch: PatchOperation = <A>(...request: PatchRequest<A>) => Effect.suspend(() => {
    if (isRawPatch(request)) {
      const [name, change] = request
      return addPatch(name, undefined, (data) => Effect.sync(() => change(data)))
    }
    const [key, change] = request
    // A speculative update to an unloaded key has nothing to change or claim.
    if (Option.isNone(peekEntry(key.name).held)) return Effect.succeedNone
    const owner = key[cacheOwner]
    return Effect.andThen(bind(key.name, owner, key.schema),
      addPatch(key.name, owner, (data) => Effect.map(key[decodeBase](owner, data), change)))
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
      yield* whileOpen(Effect.andThen(
        PubSub.publish(batches, { keys: affectedKeys, cause }),
        PubSub.publishAll(expired, affectedKeys),
      ))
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
      const versions = new Map(yield* Effect.forEach(names, (name) => Effect.map(readVersion(name), (v) => [name, v] as const)))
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
          const after = Ref.getUnsafe(state)
          const projected = (s: State) => Option.getOrUndefined(entryOf(s, name).held)?.projection
          changed = touchedAt(before, name) !== touchedAt(after, name) || projected(before) !== projected(after)
        }))
      }))
      return Effect.ensuring(operation, Effect.suspend(() => changed ? reconcile([name]) : Effect.void))
    })

  const shippedReads = (keys: ReadonlyArray<string>) =>
    Effect.map(Effect.forEach(keys, (dep) => Effect.map(version(dep), (revision) => [dep, revision] as const)), (reads) => new Map(reads))

  const shape = {
    [bindCacheKey]: bind,
    read: (key, options) => Effect.acquireUseRelease(reading(key, 1), () => read(key, options), () => reading(key, -1)),
    interruptLoads,
    peek: (name) => {
      const held = peekEntry(name).held
      for (const _ of Option.toArray(held)) used(name)
      const at = now()
      return Option.map(
        Option.filter(held, (held) => at < held.usableUntil),
        (held) => ({ data: held.data, stale: at >= held.freshUntil }),
      )
    },
    inspect: (name) => {
      const s = Ref.getUnsafe(state)
      const entry = entryOf(s, name)
      const at = now()
      return Option.map(
        Option.filter(entry.held, (held) => entry.patches.length === 0 && at < held.usableUntil),
        (held) => ({ data: held.data, version: held.version, lifetime: remaining(held, at), builtFrom: [...readsOf(s, name).keys()] }),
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
        Option.filter(entry.held, (held) => entry.patches.length === 0 && Object.is(data, held.base) && now() < held.usableUntil),
        (held) => ({ version: held.version, usableUntil: Option.getOrNull(ending(held.usableUntil)), epochs: held.epochs }),
      )
    },
    seed: (name, data, snapshot, stamp = {}, tags = []) => serially(name)(Effect.gen(function*() {
      used(name)
      const until = stamp.usableUntil ?? Number.POSITIVE_INFINITY
      const epochs = stamp.epochs ?? {}
      // Each asked only if the one before it holds: still usable and nothing held,
      // no write after the snapshot, and nothing it answers to expired since.
      const entry = yield* entryNow(name)
      if (entry.owner !== undefined && Option.isNone(entry.schema)) return false
      const free = now() < until && Option.isNone(entry.held)
      const latest = free && isLatest(yield* version(name), snapshot)
      const current = latest && (yield* currentEpochs(name, tags, epochs)) && now() < until
      if (!current) return false
      yield* fitting(name, entry.schema, data)
      if (now() >= until) return false
      yield* Ref.update(state, (s) => withEntry(s, name, (live) =>
        holding({ ...live, tags: new Set(tags) }, heldOf(data, data, 0, until, snapshot, epochs))))
      return true
    }).pipe(Effect.withSpan("Store.seed"))),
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
        }), undefined, reads)
        return true
      }).pipe(Effect.withSpan("Store.adopt", { attributes: { key: name } }))),
    revoke: (name, ifVersion, observed = {}) =>
      mutating(name, !!observed.keys?.length || !!observed.queries?.length)(Effect.gen(function*() {
        const open = generationScope.state._tag !== "Closed"
        const wanted = open && (yield* versionIs(name, Option.some(ifVersion)))
        if (wanted) yield* revoked(name, yield* shippedReads(observed.keys ?? []), observed.queries)
        return wanted
      }).pipe(Effect.withSpan("Store.revoke", { attributes: { key: name } }))),
    lifetime: Effect.fn("Store.lifetime")(function*(name: string) {
      const held = (yield* entryNow(name)).held
      const at = now()
      return Option.map(
        Option.filter(held, (held) => at < held.usableUntil),
        (held) => remaining(held, at),
      )
    }),
    isCurrent: (name, snapshot) => Effect.map(version(name), (current) => isLatest(current, snapshot)),
    set: (key, data) => mutating(key.name)(setValue(key, data)),
    update: <A>(key: CacheKey<A>, change: (data: A) => A) =>
      mutating(key.name)(Effect.gen(function*() {
        const entry = yield* entryNow(key.name)
        const owner = key[cacheOwner]
        yield* checkContract(key.name, entry, owner, key.schema)
        for (const held of Option.toArray(entry.held)) {
          const claim = claiming(owner, key.schema)
          const base = yield* key[decodeBase](owner, held.base)
          const next = change(base)
          yield* fitting(key.name, claim(entry).schema, next)
          yield* write(key.name, next, held.freshUntil, held.usableUntil, claim, undefined, readsOf(yield* Ref.get(state), key.name))
        }
      })).pipe(Effect.withSpan("Store.update", { attributes: { key: key.name } })),
    invalidate: (name) => serially(name)(Ref.update(state, (s) => touching(withEntry(s, name, staled), [name]))),
    version,
    patch,
    unpatch: (name, id) => settlePatch(name, id, "unpatch"),
    keep: (name, id) => settlePatch(name, id, "keep"),
    expire: (names) => expire(names, "explicit"),
    dependencies: (name) => Effect.map(Ref.get(state), (s) =>
      [...readsOf(s, name).keys()]),
    dependOn: (name, reads) => TxReentrantLock.withWriteLock(commits, Effect.gen(function*() {
      yield* Ref.update(state, (s) => withReads(s, name, reads))
      if (!(yield* readsCurrent(reads))) yield* expire([name], "dependency")
    })),
    touch: (names) => TxReentrantLock.withWriteLock(commits, Effect.gen(function*() {
      const revisions = yield* Effect.forEach(new Set(names), (name) => Effect.map(nextVersion(name), (v) => [name, v] as const))
      yield* Effect.uninterruptible(Effect.andThen(Effect.forEach(revisions, ([name, revision]) => setVersion(name, revision), { discard: true }), reconcile(names)))
    })),
  } satisfies Omit<StoreShape, "rotate" | "changes" | "expirations" | "retainWhile">

  return shape
})
