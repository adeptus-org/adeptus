import { Array as Arr, Context, Effect, HashMap, HashSet, Layer, Option, Ref, Schema, Stream } from "effect"
import { CountedVersion } from "../../core/cache/CacheContract"
import { CacheStorage } from "../../core/cache/CacheStorage"
import type { CacheStorageError } from "../../core/cache/CacheStorage"
import type { DataKey } from "../../core/Ids"
import { plan } from "./Graph"
import { type GraphChange, transactions, type Storage, type Transactions } from "./Protocol"

type Values = HashMap.HashMap<DataKey, string | undefined>

/**
 * A conditional change to one partition. An undefined check requires absence.
 * An undefined write removes the key. Empty writes validate a read snapshot.
 *
 * @since 0.4.0
 * @category Cache
 */
export interface AtomicBatch {
  readonly checks: Values
  readonly writes: Values
  /** Advance each listed marker once using nextMarker on its current value
   * inside the transaction. Only explicit observers compare a marker. */
  readonly advance?: ReadonlyArray<DataKey> | undefined
}

/**
 * Next expiry, family or retired entry marker for an atomic adapter. Read the previous marker and
 * store the result as part of the same commit as the batch's writes.
 *
 * @since 0.4.0
 * @category Cache
 */
export const nextMarker = (previous: string | undefined): string =>
  Option.match(Schema.decodeUnknownOption(CountedVersion)(previous), {
    onNone: () => "1.atomic",
    onSome: ([count]) => `${count + 1}.atomic`,
  })

/**
 * A shared cache backend. Commit compares every check and applies all writes
 * in one indivisible operation. False means a conflict with no writes.
 * Storage failures use the error channel. Readers never see partial batches.
 *
 * @since 0.4.0
 * @category Cache
 */
export class AtomicStorage
  extends /*#__PURE__*/ Context.Service<
    AtomicStorage,
    {
      readonly read: (key: DataKey) => Effect.Effect<string | undefined, CacheStorageError>
      readonly commit: (batch: AtomicBatch) => Effect.Effect<boolean, CacheStorageError>
    }
  >()("adeptus/AtomicStorage") {}

/**
 * Shared atomic storage for one runtime. Provide the same instance to each
 * cache that should observe the others' commits.
 *
 * @since 0.4.0
 * @category Cache
 */
export const atomicMemory: Layer.Layer<AtomicStorage> = /*#__PURE__*/ Layer.effect(
  AtomicStorage,
  Effect.gen(function* () {
    const state = yield* Ref.make(HashMap.empty<DataKey, string>())
    const at = (values: HashMap.HashMap<DataKey, string>, key: DataKey) =>
      Option.getOrUndefined(HashMap.get(values, key))
    return AtomicStorage.of({
      read: (key) => Effect.map(Ref.get(state), (values) => at(values, key)),
      commit: ({ checks, writes, advance }) =>
        Ref.modify(state, (values) => {
          for (const [key, expected] of checks) if (at(values, key) !== expected) return [false, values]
          const next = HashMap.mutate(values, (draft) => {
            for (const key of advance ?? []) HashMap.set(draft, key, nextMarker(at(values, key)))
            for (const [key, value] of writes) {
              if (value === undefined) HashMap.remove(draft, key)
              else HashMap.set(draft, key, value)
            }
          })
          return [true, next]
        }),
    })
  }),
)

interface Journal extends Omit<AtomicBatch, "advance"> {
  readonly graph: HashMap.HashMap<string, GraphChange>
  readonly markers: HashSet.HashSet<DataKey>
  readonly after: Effect.Effect<void>
}

const MAX_RETRIES = 3

// Nested validity checks join the caller's read set. Only storage operations
// run in this context. Application code and notifications run outside it.
const current = /*#__PURE__*/ Context.Reference<
  | {
      readonly owner: AtomicStorage["Service"]
      readonly ref: Ref.Ref<Journal>
    }
  | undefined
>("adeptus/cache/AtomicBatch", { defaultValue: () => undefined })

const bridge = (storage: AtomicStorage["Service"]): Storage => {
  const active = Effect.map(current, (batch) => (batch?.owner === storage ? batch.ref : undefined))
  const report = (error: CacheStorageError) => Effect.logWarning(error.message, error.cause)
  const run: Transactions["run"] = (prepare, rejected, retry = false, isOpen) =>
    Effect.gen(function* () {
      if (yield* active) return yield* prepare
      // Only unconditional set and expiry can repeat preparation. Keep
      // contention bounded even when an adapter always reports a conflict.
      for (let attempt = 0; ; attempt++) {
        const ref = yield* Ref.make<Journal>({
          checks: HashMap.empty(),
          writes: HashMap.empty(),
          graph: HashMap.empty(),
          markers: HashSet.empty(),
          after: Effect.void,
        })
        const result = yield* Effect.provideService(prepare, current, { owner: storage, ref })
        const batch = yield* Ref.get(ref)
        const original = { checks: batch.checks, writes: batch.writes, advance: [...batch.markers] }
        const changes = [...HashMap.values(batch.graph)]
        for (let replan = 0; ; replan++) {
          const prepared = Arr.isArrayNonEmpty(changes)
            ? yield* plan(storage, original, changes).pipe(Effect.tapError(report))
            : undefined
          if ((changes.length && !prepared) || (isOpen && !isOpen())) return rejected()
          const submit = storage.commit(prepared?.batch ?? original).pipe(
            Effect.tap((ok) => (ok ? batch.after : Effect.void)),
            Effect.tapError(report),
          )
          const accepted = yield* HashMap.size(batch.writes) ? Effect.uninterruptible(submit) : submit
          if (accepted) return result
          if (retry || !prepared || replan === MAX_RETRIES || !(yield* prepared.changed)) break
        }
        if (!retry || attempt === MAX_RETRIES) return rejected()
        yield* Effect.yieldNow
      }
    })
  const afterCommit: Transactions["afterCommit"] = (change) =>
    Effect.flatMap(active, (ref) =>
      ref ? Ref.update(ref, (s) => ({ ...s, after: Effect.andThen(s.after, change) })) : change,
    )
  const get = Effect.fnUntraced(function* (key: DataKey) {
    const ref = yield* active
    if (!ref) return Option.fromUndefinedOr(yield* storage.read(key).pipe(Effect.tapError(report)))
    const { checks, writes } = yield* Ref.get(ref)
    const known = Option.orElse(HashMap.get(writes, key), () => HashMap.get(checks, key))
    if (Option.isSome(known)) return Option.fromUndefinedOr(known.value)
    const value = yield* storage.read(key).pipe(Effect.tapError(report))
    yield* Ref.update(ref, (s) => ({ ...s, checks: HashMap.set(s.checks, key, value) }))
    return Option.fromUndefinedOr(value)
  })
  const stage = (key: DataKey, value?: string) =>
    Effect.flatMap(active, (ref) =>
      ref
        ? Ref.update(ref, (s) => ({ ...s, writes: HashMap.set(s.writes, key, value) }))
        : Effect.die("Atomic storage write outside publication"),
    )
  const track: Transactions["track"] = (change) =>
    Effect.flatMap(active, (ref) =>
      ref
        ? Ref.update(ref, (s) => ({ ...s, graph: HashMap.set(s.graph, change.kind + change.name, change) }))
        : Effect.die("Dependency outside publication"),
    )
  const advance = (key: DataKey) =>
    Effect.flatMap(active, (ref) =>
      ref
        ? Ref.update(ref, (s) => ({ ...s, markers: HashSet.add(s.markers, key) }))
        : Effect.die("Expiry outside publication"),
    )
  return {
    [transactions]: { run, afterCommit, advance, track, nextMarker },
    get,
    set: stage,
    remove: stage,
    changes: Effect.succeed(Stream.empty),
  }
}

export const adapter = /*#__PURE__*/ Layer.effect(CacheStorage, Effect.map(AtomicStorage, bridge))
