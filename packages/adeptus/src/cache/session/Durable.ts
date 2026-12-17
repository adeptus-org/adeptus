import { Boolean as Bool, Context, Effect, Layer, Option, Record, Schema, Stream } from "effect"
import type { Clock, Random, Scope } from "effect"
import { CountedVersion, VersionToken } from "../../core/cache/CacheContract"
import type { Codec } from "../../core/cache/CacheContract"
import { transactions, type Storage as Backend, type Transactions } from "../storage/Protocol"
import { DataKey } from "../../core/Ids"
import { expiryNames } from "../../core/cache/Coherence"

// One session's part of the storage port: what a key's version is, when each name was
// last expired, and what the storage keeps of a value. The storage only keeps text by
// key: versions, expiry stamps and the records below are this module's, partitioned by
// session, and what it reads back is parsed here.

/** How long the storage keeps a value at most, whatever its response said. */
const STORED_FOR_MILLIS = 7 * 24 * 60 * 60 * 1000

/** What the storage keeps of a key: its value, encoded with the read's schema as JSON,
 * the times its response allowed, and until when the storage keeps it at all. */
const Stored = /*#__PURE__*/ Schema.Struct({
  value: Schema.Unknown,
  freshUntil: Schema.Number,
  usableUntil: Schema.Number,
  storedUntil: Schema.Number,
  version: /*#__PURE__*/ Schema.optional(VersionToken),
  epochs: /*#__PURE__*/ Schema.optional(/*#__PURE__*/ Schema.Record(Schema.String, VersionToken)),
  tags: /*#__PURE__*/ Schema.optional(/*#__PURE__*/ Schema.Array(Schema.String)),
  reads: /*#__PURE__*/ Schema.optional(
    /*#__PURE__*/ Schema.Array(/*#__PURE__*/ Schema.Tuple([Schema.String, VersionToken])),
  ),
})
/** A record as the storage keeps it: JSON text. */
const StoredText = /*#__PURE__*/ Schema.fromJsonString(/*#__PURE__*/ Schema.toCodecJson(Stored))
const decodeStored = /*#__PURE__*/ Schema.decodeUnknownOption(StoredText)
const encodeStored = /*#__PURE__*/ Schema.encodeEffect(StoredText)

/** A value as a session reads it back: decoded with the schema it was read with. */
export type Timed = Omit<typeof Stored.Type, "storedUntil">

/** A time as the storage keeps it: for ever is the greatest number JSON has. */
const finite = (n: number) =>
  Bool.match(Number.isFinite(n), { onTrue: () => n, onFalse: () => Number.MAX_SAFE_INTEGER })

/** Where a session's names live in the storage: its own partition, the version and the
 * expiry of each name apart from its value. */
const keysOf = (identity: string, atomic: boolean) => {
  const partition = atomic
    ? `${identity.length}:${identity}`
    : Bool.match(identity === "", { onTrue: () => "adeptus", onFalse: () => `adeptus.${identity}` })
  const values = atomic ? `${partition}:value:` : `${partition}:`
  const versions = `${partition}:version:`
  return {
    value: (name: string) => DataKey.make(`${values}${name}`),
    version: (name: string) => DataKey.make(`${versions}${name}`),
    expiry: (name: string) => DataKey.make(`${partition}:expiry:${name}`),
    /** What changes with every expiry, of any name, by any writer. */
    expiries: DataKey.make(`${partition}:expiries`),
    /** Whether a storage key is the version of one of this session's names. */
    isVersion: (key: string) => key.startsWith(versions),
    /** The name a version key of this session is the version of. */
    nameOfVersion: (key: string) => key.slice(versions.length),
  }
}

/** The storage, revisions and expiry epochs of one Store session. */
export const open = (identity: string, storage: Backend, clock: Clock.Clock, random: Random.Random) => {
  const atomic = storage[transactions]
  const transact: Transactions["run"] = atomic?.run ?? ((prepare) => prepare)
  const afterCommit: Transactions["afterCommit"] = atomic?.afterCommit ?? ((change) => change)
  const keys = keysOf(identity, !!atomic)
  // The storage may refuse a write (its quota, a private window): memory still holds
  // the value, so the cache goes on, and the log says what was not kept.
  const unkept = (message: string) => Effect.ignore({ log: "Warn", message })
  /** What the storage keeps under a key. It never fails a read: what it cannot give is
   * what it does not hold. */
  const read = (key: DataKey) => storage.get(key).pipe(Effect.orElseSucceed(Option.none<string>))
  /** A token kept under a key, or "" where none is, or where what is kept is none. */
  const tokenAt = (key: DataKey) =>
    Effect.map(read(key), (text) =>
      Option.getOrElse(Option.flatMap(text, Schema.decodeUnknownOption(VersionToken)), (): VersionToken => ""),
    )

  // Versions: a token per write. Another tab's write gives another token, so a
  // snapshot is current only if no write, here or there, came after it. A version the
  // storage refused stays here, so this session still tells its writes apart.
  const unwritten = new Map<string, string>()
  const version = (name: string) =>
    Effect.suspend(() => {
      const local = unwritten.get(name)
      if (local !== undefined) return Effect.succeed(local)
      return tokenAt(keys.version(name))
    })
  /** Whether the key's version is the one expected, where one is. */
  const versionIs = (name: string, expected: Option.Option<string>) =>
    Option.match(expected, {
      onNone: () => Effect.succeed(true),
      onSome: (expected) => Effect.map(version(name), (current) => current === expected),
    })
  // The count of the token before, one more; anything else (never written, or not a
  // token) counts none.
  const countOf = (previous: string) =>
    Option.match(Schema.decodeUnknownOption(CountedVersion)(previous), { onNone: () => 0, onSome: ([count]) => count })
  const nextToken = (previous: string) => `${countOf(previous) + 1}.${random.nextIntUnsafe().toString(36)}`
  const nextVersion = (name: string) =>
    Effect.map(version(name), (previous) => ({ previous, token: nextToken(previous) }))
  const setVersion = (name: string, token: string) =>
    storage.set(keys.version(name), token).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          unwritten.delete(name)
        }),
      ),
      Effect.tapError(() =>
        Effect.sync(() => {
          unwritten.set(name, token)
        }),
      ),
      unkept("A key's version could not be written to the storage"),
    )

  const epoch = (name: string) => tokenAt(keys.expiry(name))
  const epochsOf = (names: Iterable<string>) =>
    Effect.map(
      Effect.forEach(names, (name) => Effect.map(epoch(name), (v) => [name, v] as const)),
      Object.fromEntries,
    )
  /** Whether none of what makes the key old was expired since the stamps were taken. */
  const currentEpochs = (name: string, tags: Iterable<string>, stamps: Readonly<Record<string, string>>) =>
    Effect.map(
      Effect.findFirst(expiryNames(name, tags), (key) =>
        Effect.map(epoch(key), (current) => current !== Option.getOrElse(Record.get(stamps, key), () => "")),
      ),
      Option.isNone,
    )

  /** What the storage keeps of a value, decoded with `schema`: none once the storage
   * need not keep it any more, or where what it keeps is not of that schema. */
  const load = (name: string, schema: Codec): Effect.Effect<Option.Option<Timed>> =>
    Effect.gen(function* () {
      const stored = Option.flatMap(yield* read(keys.value(name)), decodeStored)
      if (Option.isNone(stored) || clock.currentTimeMillisUnsafe() >= stored.value.storedUntil) return Option.none()
      const saved = stored.value
      return Option.map(Schema.decodeUnknownOption(Schema.toCodecJson(schema))(saved.value), (value): Timed => ({
        ...saved,
        value,
      }))
    })

  // A cold session has no memory graph. A tag may have expired while neither
  // parent nor child was in memory, leaving the child's own revision unchanged.
  const storedReadsCurrent = Effect.fnUntraced(function* (reads: Iterable<readonly [string, string]>) {
    const pending = new Map(reads)
    for (const [key, expected] of pending) {
      if ((yield* version(key)) !== expected) return false
      const child = yield* load(key, Schema.Unknown)
      if (Option.isNone(child)) continue
      const saved = child.value
      if (!(yield* currentEpochs(key, saved.tags ?? [], saved.epochs ?? {}))) return false
      for (const [dep, revision] of saved.reads ?? []) {
        if (pending.has(dep) && pending.get(dep) !== revision) return false
        pending.set(dep, revision)
      }
    }
    return true
  })

  /** A value in memory and its stored copy depend on the same observations. */
  const validate = Effect.fnUntraced(function* (
    name: string,
    value: Pick<Timed, "version" | "epochs">,
    tags: Iterable<string>,
    reads: Iterable<readonly [string, string]>,
  ) {
    return (
      (yield* versionIs(name, Option.fromUndefinedOr(value.version))) &&
      (yield* currentEpochs(name, tags, value.epochs ?? {})) &&
      (yield* storedReadsCurrent(reads))
    )
  })

  const isCurrent = (...args: Parameters<typeof validate>) =>
    transact(validate(...args), () => false).pipe(Effect.orElseSucceed(() => false))

  const restore = Effect.fnUntraced(function* (
    name: string,
    schema: Codec,
    tagsOf?: (value: unknown) => ReadonlyArray<string>,
  ) {
    const found = yield* load(name, schema)
    if (Option.isNone(found)) return found
    const saved = found.value
    const current = yield* validate(name, saved, saved.tags ?? tagsOf?.(saved.value) ?? [], saved.reads ?? [])
    return current ? found : Option.none()
  })

  const fromStore = (...args: Parameters<typeof restore>) =>
    transact(restore(...args), Option.none<Timed>).pipe(Effect.orElseSucceed(Option.none<Timed>))

  const unstore = (name: string) =>
    storage.remove(keys.value(name)).pipe(unkept("A key could not be removed from the storage"))

  /** Lets go of all a key keeps in the storage: its value and its version. For a
   * storage that is only memory, once memory forgets the key. */
  const forget = (name: string) =>
    Effect.andThen(
      unstore(name),
      storage.remove(keys.version(name)).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            unwritten.delete(name)
          }),
        ),
        unkept("A key's version could not be removed from the storage"),
      ),
    )

  const nextEpoch = (name: string) => Effect.map(epoch(name), (previous) => ({ previous, token: nextToken(previous) }))
  // The last epoch this session wrote of each name, and the one it found there: what
  // tells its own expiries, which it follows in memory, from another writer's.
  const own = new Map<string, { readonly previous: string; readonly token: string }>()
  const setEpoch = (name: string, next: { readonly previous: string; readonly token: string }) =>
    storage.set(keys.expiry(name), next.token).pipe(
      Effect.tap(() =>
        afterCommit(
          Effect.sync(() => {
            own.set(name, next)
          }),
        ),
      ),
      unkept("A key's expiry could not be written to the storage"),
    )
  /** Whether the epoch of `name` went from `before` to `now` by this session's own
   * expiry alone. */
  const ownEpoch = (name: string, before: string, now: string) =>
    Effect.sync(() => {
      const last = own.get(name)
      return last !== undefined && last.previous === before && last.token === now
    })
  /** A token another one replaces with every expiry any writer of the storage made:
   * while it is the one a held value's epochs were checked at, they still are current.
   * Written after the epochs it follows, so one who reads it unchanged and then finds
   * an epoch moved checks again next time, never the other way round. */
  const expiries = tokenAt(keys.expiries)
  const expired = Effect.flatMap(expiries, (previous) =>
    storage.set(keys.expiries, nextToken(previous)).pipe(unkept("An expiry could not be written to the storage")),
  )
  /** Bracket each batch of name changes so concurrent readers can detect
   * an expiry even when they read a stamp while the batch is being written. */
  const advanceEpochs = Effect.fnUntraced(function* (names: Iterable<string>) {
    const markers = yield* Effect.forEach(names, (name) => Effect.map(nextEpoch(name), (next) => [name, next] as const))
    if (markers.length > 0) {
      yield* expired
      yield* Effect.forEach(markers, ([name, next]) => setEpoch(name, next), { discard: true })
      yield* expired
    }
    // A refused epoch must not invalidate the replacement in memory.
    return Object.fromEntries(
      markers.map(([name, next]) => [name, atomic || own.get(name) === next ? next.token : next.previous]),
    )
  })
  // The value is JSON already (the read's schema encoded it), so the record always
  // encodes: what can still go wrong is the storage's.
  const save = (name: string, value: Timed) =>
    encodeStored({
      ...value,
      freshUntil: finite(value.freshUntil),
      usableUntil: finite(value.usableUntil),
      storedUntil: clock.currentTimeMillisUnsafe() + STORED_FOR_MILLIS,
    }).pipe(
      Effect.flatMap((text) => storage.set(keys.value(name), text)),
      unkept("A key's value could not be written to the storage"),
    )

  /** Starts listening for the names whose version another writer changes, and gives
   * them as the storage hears of them, from that moment on. */
  const changedElsewhere: Effect.Effect<Stream.Stream<string>, never, Scope.Scope> = Effect.map(
    storage.changes,
    (changes) => changes.pipe(Stream.filter(keys.isVersion), Stream.map(keys.nameOfVersion)),
  )

  return {
    transact,
    afterCommit,
    atomic: !!atomic,
    storedReadsCurrent,
    version,
    nextVersion,
    setVersion,
    versionIs,
    epochsOf,
    isCurrent,
    fromStore,
    unstore,
    forget,
    advanceEpochs,
    ownEpoch,
    expiries,
    save,
    changedElsewhere,
  }
}

export type Storage = ReturnType<typeof open>

/** One session's storage, as its pieces read it: each names only what it uses. */
export class SessionStorage
  extends /*#__PURE__*/ Context.Service<SessionStorage, Storage>()("adeptus/cache/SessionStorage") {}

export const layer = (...given: Parameters<typeof open>) => Layer.sync(SessionStorage, () => open(...given))
