import { Boolean as Bool, Context, Effect, Exit, Layer, Option, PrimaryKey, Record, Schema } from "effect"
import { KeyValueStore, Persistable, Persistence } from "effect/persistence"
import type { Random } from "effect"
import { CountedVersion, VersionToken } from "../core/cache/CacheContract"
import type { Codec } from "../core/cache/CacheContract"
import { levelsOf } from "../core/query/Tag"

/** How long the store keeps a value at most, whatever its response said. */
const STORED_FOR_MILLIS = 7 * 24 * 60 * 60 * 1000

/** What the store keeps of a key: its value, encoded with the read's schema, and the
 * times its response allowed. */
const Timed = (schema: Codec) =>
  Schema.Struct({
    value: schema,
    freshUntil: Schema.Number,
    usableUntil: Schema.Number,
    version: Schema.optional(VersionToken),
    epochs: Schema.optional(Schema.Record(Schema.String, VersionToken)),
    tags: Schema.optional(Schema.Array(Schema.String)),
    reads: Schema.optional(Schema.Array(Schema.Tuple([Schema.String, VersionToken]))),
  })
const AnyTimed = Timed(Schema.Unknown)
export type Timed = typeof AnyTimed.Type

/** A key as `Persistence` wants it: `Persistable`, its value encoded with the read's schema. */
class StoreKey implements Persistable.Persistable<Codec, typeof Schema.Never> {
  constructor(
    readonly name: string,
    readonly schema: Codec,
  ) {}
  get [Persistable.symbol]() {
    return { success: Timed(this.schema), error: Schema.Never }
  }
  [PrimaryKey.symbol]() {
    return this.name
  }
}

/** A time as the storage keeps it: for ever is the greatest number JSON has. */
const finite = (n: number) =>
  Bool.match(Number.isFinite(n), { onTrue: () => n, onFalse: () => Number.MAX_SAFE_INTEGER })

/** A key, each prefix of it up to a `#`, and its tags (their groups included where
 * they were declared): every name whose expiry makes the key old. */
export const expiryNames = (name: string, tags: Iterable<string>) => new Set([...levelsOf(name), ...tags])

/** The storage, revisions and expiry epochs of one Store session. */
export const open = /*#__PURE__*/ Effect.fnUntraced(function* (
  identity: string,
  kvs: KeyValueStore.KeyValueStore,
  persistence: Persistence.Persistence["Service"],
  random: Random.Random,
) {
  const prefix = Bool.match(identity === "", { onTrue: () => "adeptus", onFalse: () => `adeptus.${identity}` })
  const versions = KeyValueStore.prefix(kvs, `${prefix}:version:`)
  const expiryVersions = KeyValueStore.prefix(kvs, `${prefix}:expiry:`)
  const store = yield* persistence.make({ storeId: prefix, timeToLive: () => STORED_FOR_MILLIS })
  // Versions: a token per write. Another tab's write gives another token, so a
  // snapshot is current only if no write, here or there, came after it. The store
  // never fails a read: what it cannot give is what it does not hold.
  const unwritten = new Map<string, string>()
  const version = (name: string) =>
    Effect.suspend(() => {
      const local = unwritten.get(name)
      if (local !== undefined) return Effect.succeed(local)
      return versions.get(name).pipe(
        // Written by this tab or another, or by anything else with the same key: decoded.
        Effect.flatMap((raw) => Schema.decodeUnknownEffect(VersionToken)(raw ?? "")),
        Effect.orElseSucceed((): VersionToken => ""),
      )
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
  // The storage may refuse a write (its quota, a private window): memory still holds
  // the value, so the cache goes on, and the log says what was not kept.
  const unkept = (message: string) => Effect.ignore({ log: "Warn", message })
  const setVersion = (name: string, token: string) =>
    versions.set(name, token).pipe(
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

  const epoch = (name: string) =>
    expiryVersions.get(name).pipe(
      Effect.map((value) => value ?? ""),
      Effect.orElseSucceed(() => ""),
    )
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

  const load = (name: string, schema: Codec): Effect.Effect<Option.Option<Timed>> =>
    Effect.map(Effect.option(store.get(new StoreKey(name, schema))), (found) =>
      found.pipe(Option.flatMap(Option.fromNullishOr), Option.flatMap(Exit.getSuccess)),
    )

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

  const fromStore = Effect.fnUntraced(function* (
    name: string,
    schema: Codec,
    tagsOf?: (value: unknown) => ReadonlyArray<string>,
  ) {
    const found = yield* load(name, schema)
    if (Option.isNone(found)) return found
    const saved = found.value
    const current =
      (yield* currentEpochs(name, saved.tags ?? tagsOf?.(saved.value) ?? [], saved.epochs ?? {})) &&
      (yield* versionIs(name, Option.fromUndefinedOr(saved.version))) &&
      (yield* storedReadsCurrent(saved.reads ?? []))
    return current ? found : Option.none()
  })

  const unstore = (name: string) =>
    store.remove(new StoreKey(name, Schema.Unknown)).pipe(unkept("A key could not be removed from the storage"))

  /** Lets go of all a key keeps in the storage: its value and its version. For a
   * storage that is only memory, once memory forgets the key. */
  const forget = (name: string) =>
    Effect.andThen(
      unstore(name),
      versions.remove(name).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            unwritten.delete(name)
          }),
        ),
        unkept("A key's version could not be removed from the storage"),
      ),
    )

  const nextEpoch = (name: string) => Effect.map(epoch(name), nextToken)
  const setEpoch = (name: string, revision: string) =>
    expiryVersions.set(name, revision).pipe(unkept("A key's expiry could not be written to the storage"))
  const save = (name: string, value: Timed) =>
    store
      .set(
        new StoreKey(name, Schema.Unknown),
        Exit.succeed({
          ...value,
          freshUntil: finite(value.freshUntil),
          usableUntil: finite(value.usableUntil),
        }),
      )
      .pipe(unkept("A key's value could not be written to the storage"))
  return {
    version,
    nextVersion,
    setVersion,
    versionIs,
    epochsOf,
    currentEpochs,
    storedReadsCurrent,
    fromStore,
    unstore,
    forget,
    nextEpoch,
    setEpoch,
    save,
  }
})

export type Storage = Effect.Success<ReturnType<typeof open>>

/** One session's storage, as its pieces read it: each names only what it uses. */
export class SessionStorage
  extends /*#__PURE__*/ Context.Service<SessionStorage, Storage>()("adeptus/cache/SessionStorage") {}

export const layer = (...given: Parameters<typeof open>) => Layer.effect(SessionStorage, open(...given))
