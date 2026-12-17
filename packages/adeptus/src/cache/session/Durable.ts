import { Context, Effect, Option, Record, Ref, Schema, Stream } from "effect"
import { entryOf, type State } from "./State"
import type { Clock, Random, Scope } from "effect"
import { CountedVersion, VersionToken } from "../../core/cache/CacheContract"
import type { Codec } from "../../core/cache/CacheContract"
import { keysOf } from "../storage/Addresses"
import { transactions, type Storage as Backend, type Transactions } from "../storage/Protocol"
import { CacheStorageError } from "../../core/cache/CacheStorage"
import { DataKey } from "../../core/Ids"
import { queryNameOfTag } from "../../core/query/Key"
import { affectedFamily, expiryNames, inputNames } from "../../core/cache/Coherence"

// One session's part of the storage port: what a key's version is, when each name was
// last expired, and what the storage keeps of a value. The storage only keeps text by
// key: versions, expiry stamps and the records below are this module's, partitioned by
// session, and what it reads back is parsed here.

/** How long the storage keeps a value at most, whatever its response said. */
const STORED_FOR_MILLIS = 7 * 24 * 60 * 60 * 1000

// Dependency checks outlive the encoded payload, including for keys whose
// contract permits memory only. A proof belongs to exactly one revision.
const Evidence = /*#__PURE__*/ Schema.Struct({
  version: VersionToken,
  epochs: /*#__PURE__*/ Schema.Record(Schema.String, VersionToken),
  tags: /*#__PURE__*/ Schema.Array(Schema.String),
  reads: /*#__PURE__*/ Schema.Array(/*#__PURE__*/ Schema.Tuple([Schema.String, VersionToken])),
})
const EvidenceText = /*#__PURE__*/ Schema.fromJsonString(Evidence)
const decodeEvidence = /*#__PURE__*/ Schema.decodeUnknownEffect(EvidenceText)
const encodeEvidence = /*#__PURE__*/ Schema.encodeSync(EvidenceText)

/** What the storage keeps of a key: its value, encoded with the read's schema as JSON,
 * the times its response allowed, and until when the storage keeps it at all. */
const Stored = /*#__PURE__*/ Schema.Struct({
  value: Schema.Unknown,
  freshUntil: Schema.Number,
  usableUntil: Schema.Number,
  storedUntil: Schema.Number,
  version: /*#__PURE__*/ Schema.optional(VersionToken),
  epochs: /*#__PURE__*/ Schema.optional(Evidence.fields.epochs),
  tags: /*#__PURE__*/ Schema.optional(Evidence.fields.tags),
  reads: /*#__PURE__*/ Schema.optional(Evidence.fields.reads),
})
/** A record as the storage keeps it: JSON text. */
const StoredText = /*#__PURE__*/ Schema.fromJsonString(/*#__PURE__*/ Schema.toCodecJson(Stored))
const decodeStored = /*#__PURE__*/ Schema.decodeUnknownOption(StoredText)
const encodeStored = /*#__PURE__*/ Schema.encodeEffect(StoredText)

/** A value as a session reads it back: decoded with the schema it was read with. */
export type Timed = Omit<typeof Stored.Type, "storedUntil">

/** A time as the storage keeps it: for ever is the greatest number JSON has. */
const finite = (n: number) => (Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER)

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
  // Only an absent key has the initial revision. Failed and malformed
  // observations cannot be used as evidence across a suspended load.
  const decodeToken = Schema.decodeUnknownEffect(VersionToken)
  const observeToken = (key: DataKey) =>
    Effect.flatMap(storage.get(key), (text) =>
      Option.match(text, {
        onNone: () => Effect.succeed(""),
        onSome: (value) =>
          decodeToken(value).pipe(Effect.mapError((cause) => new CacheStorageError({ key, operation: "get", cause }))),
      }),
    )
  const tokenAt = (key: DataKey) => observeToken(key).pipe(Effect.orElseSucceed(() => ""))

  // Versions: a token per write. Another tab's write gives another token, so a
  // snapshot is current only if no write, here or there, came after it. A version the
  // storage refused stays here, so this session still tells its writes apart.
  const unwritten = new Map<string, { version: string; proof?: typeof Evidence.Type | undefined }>()
  const observeVersion = (name: string) =>
    Effect.suspend(() => {
      const local = unwritten.get(name)?.version
      return local !== undefined ? Effect.succeed(local) : observeToken(keys.version(name))
    })
  // A family edge has its own revision. Changing a member must never
  // advance the invalidateAll epoch shared by its siblings.
  const observeInput = (name: string) =>
    Option.isSome(queryNameOfTag(name)) ? observeToken(keys.family(name)) : observeVersion(name)
  const version = (name: string) => observeVersion(name).pipe(Effect.orElseSucceed(() => ""))
  const observeEpochs = (names: Iterable<string>) =>
    Effect.map(
      Effect.forEach(names, (key) => Effect.map(observeToken(keys.expiry(key)), (v) => [key, v] as const)),
      Object.fromEntries,
    )
  const capture = (name: string, names: Iterable<string>, start: boolean, includeMarker = true) =>
    Effect.gen(function* () {
      const before = start ? yield* observeVersion(name) : undefined
      const marker = start ? yield* observeToken(keys.expiries) : undefined
      const epochs = yield* observeEpochs(names)
      const token = marker ?? (includeMarker ? yield* observeToken(keys.expiries) : "")
      const version = before ?? (yield* observeVersion(name))
      return { version, token, epochs }
    })
  const observe = (...args: Parameters<typeof capture>) => capture(...args).pipe(Effect.orElseSucceed(() => undefined))
  /** Whether the key's version is the one expected, where one is. */
  const versionIs = (name: string, expected: Option.Option<string>) =>
    Option.isNone(expected)
      ? Effect.succeed(true)
      : observeVersion(name).pipe(Effect.map((current) => current === expected.value))
  // The count of the token before, one more; anything else (never written, or not a
  // token) counts none.
  const countOf = (previous: string) =>
    Option.getOrUndefined(Schema.decodeUnknownOption(CountedVersion)(previous))?.[0] ?? 0
  const nextToken = (previous: string) => `${countOf(previous) + 1}.${random.nextIntUnsafe().toString(36)}`
  const nextVersion = (name: string, indirect = false) =>
    Effect.map(atomic ? observeVersion(name) : version(name), (previous) => ({
      previous,
      token: atomic && indirect ? atomic.nextMarker(previous) : nextToken(previous),
    }))
  const advanceFamily = Effect.fnUntraced(function* (name: string) {
    const family = affectedFamily(name)
    if (family === undefined) return
    const address = keys.family(family)
    yield* storage.set(address, nextToken(yield* observeToken(address)))
  })
  const setVersion = (name: string, token: string, proof?: Omit<typeof Evidence.Type, "version">) =>
    storage.set(keys.version(name), token).pipe(
      Effect.tap(() =>
        atomic ? atomic.track({ partition: keys.partition, kind: "version", name, proof }) : advanceFamily(name),
      ),
      Effect.tap(() =>
        proof
          ? storage.set(keys.evidence(name), encodeEvidence({ version: token, ...proof }))
          : storage.remove(keys.evidence(name)),
      ),
      Effect.tap(() =>
        Effect.sync(() => {
          unwritten.delete(name)
        }),
      ),
      Effect.tapError(() =>
        Effect.sync(() => {
          unwritten.set(name, { version: token, proof: proof && { version: token, ...proof } })
        }),
      ),
      unkept("A key's version could not be written to the storage"),
    )

  const epoch = (name: string) => (atomic ? observeToken(keys.expiry(name)) : tokenAt(keys.expiry(name)))
  const epochsOf = (names: Iterable<string>) =>
    Effect.map(
      Effect.forEach(names, (name) => Effect.map(epoch(name), (v) => [name, v] as const)),
      Object.fromEntries,
    )
  /** Whether none of what makes the key old was expired since the stamps were taken. */
  const currentEpochs = (name: string, tags: Iterable<string>, stamps: Readonly<Record<string, string>>) =>
    Effect.map(
      Effect.findFirst(expiryNames(name, tags), (key) =>
        observeToken(keys.expiry(key)).pipe(
          Effect.map((current) => current !== Option.getOrElse(Record.get(stamps, key), () => "")),
        ),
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
  const storedReadsCurrent = Effect.fnUntraced(function* (reads: Iterable<readonly [string, string]>, name: string) {
    const pending = new Map(reads)
    if (!pending.size) return true
    // Publishing this key retires both exact and family observers, even
    // when the edge back to the key is only present in stored evidence.
    const retired = inputNames(name)
    for (const [key, expected] of pending) {
      if (retired.includes(key)) return false
      if ((yield* observeInput(key)) !== expected) return false
      if (!expected || Option.isSome(queryNameOfTag(key))) continue
      const address = keys.evidence(key)
      const proof = unwritten.has(key)
        ? Option.fromUndefinedOr(unwritten.get(key)?.proof)
        : yield* Option.match(yield* storage.get(address), {
            onNone: () => Effect.succeedNone,
            onSome: (text) =>
              decodeEvidence(text).pipe(
                Effect.mapError((cause) => new CacheStorageError({ key: address, operation: "get", cause })),
                Effect.asSome,
              ),
          })
      if (Option.isNone(proof) || proof.value.version !== expected) return false
      const saved = proof.value
      if (!(yield* currentEpochs(key, saved.tags, saved.epochs))) return false
      for (const [dep, revision] of saved.reads) {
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
      (yield* storedReadsCurrent(reads, name))
    )
  })

  const checked = (...args: Parameters<typeof validate>) => transact(validate(...args), () => false)
  const isCurrent = (...args: Parameters<typeof validate>) => checked(...args).pipe(Effect.orElseSucceed(() => false))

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

  const nextEpoch = (name: string) => Effect.map(epoch(name), (previous) => ({ previous, token: nextToken(previous) }))
  // The last epoch this session wrote of each name, and the one it found there: what
  // tells its own expiries, which it follows in memory, from another writer's.
  const own = new Map<string, { readonly previous: string; readonly token: string }>()
  const setEpoch = (name: string, next: { readonly previous: string; readonly token: string }) =>
    storage.set(keys.expiry(name), next.token).pipe(
      Effect.tap(() => (atomic ? atomic.track({ partition: keys.partition, kind: "expiry", name }) : Effect.void)),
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
      if (!atomic) yield* expired
      yield* Effect.forEach(markers, ([name, next]) => setEpoch(name, next), { discard: true })
      yield* atomic ? atomic.advance(keys.expiries) : expired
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

    epochsOf,
    checked,
    capture,
    observeInput,
    isCurrent,
    fromStore,
    unstore,

    advanceEpochs,
    ownEpoch,
    observe,
    save,
    changedElsewhere,
  }
}

export type Storage = ReturnType<typeof open>

/** One session's storage, as its pieces read it: each names only what it uses. */
export class SessionStorage
  extends /*#__PURE__*/ Context.Service<SessionStorage, Storage>()("adeptus/cache/SessionStorage") {}

/** A private generation has exactly one authority. Publication installs
 * revisions and values together on this Ref, collection drops them there. */
export const memory = (state: Ref.Ref<State>): Storage => {
  const at = (s: State, key: string) => entryOf(s, key).revision ?? ""
  const version = (key: string) => Ref.get(state).pipe(Effect.map((s) => at(s, key)))
  const capture = (key: string) => Effect.map(version(key), (version) => ({ version, epochs: {}, token: "" }))
  const checked = (
    name: string,
    value: Pick<Timed, "version">,
    _tags: Iterable<string>,
    reads: Iterable<readonly [string, string]>,
  ) =>
    Effect.map(
      Ref.get(state),
      (s) => at(s, name) === value.version && Array.from(reads).every(([key, expected]) => at(s, key) === expected),
    )
  const skip = () => Effect.void
  const empty = () => Effect.succeed({})
  return {
    atomic: false,
    transact: (prepare) => prepare,
    afterCommit: (change) => change,
    version,
    observeInput: version,
    capture,
    observe: capture,
    checked,
    isCurrent: checked,
    nextVersion: (name) =>
      Effect.map(Ref.get(state), (s) => ({ previous: at(s, name), token: `${s.clock + 1}.local` })),
    setVersion: skip,
    save: skip,
    unstore: skip,
    epochsOf: empty,
    advanceEpochs: empty,
    ownEpoch: () => Effect.succeed(false),
    fromStore: () => Effect.succeedNone,
    changedElsewhere: Effect.succeed(Stream.empty),
    storedReadsCurrent: (reads) =>
      Effect.map(Ref.get(state), (s) => Array.from(reads).every(([key, v]) => at(s, key) === v)),
  }
}
