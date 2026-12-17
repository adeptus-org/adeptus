import { Context, Effect, HashMap, Layer, Option, Ref, Schema, Stream } from "effect"
import { CountedVersion } from "../../core/cache/CacheContract"
import { CacheStorage } from "../../core/cache/CacheStorage"
import type { CacheStorageError } from "../../core/cache/CacheStorage"
import type { DataKey } from "../../core/Ids"
import { transactions, type Storage, type Transactions } from "./Protocol"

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
  /** Advance this marker from its current value inside the transaction.
   * Use nextMarker even when its key is absent. It is independent of checks. */
  readonly advance?: DataKey | undefined
}

/**
 * Next expiry marker for an atomic adapter. Read the previous marker and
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
            if (advance !== undefined) HashMap.set(draft, advance, nextMarker(at(values, advance)))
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

interface Journal extends AtomicBatch {
  readonly after: Effect.Effect<void>
  readonly failure?: CacheStorageError
}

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
        const ref = yield* Ref.make<Journal>({ checks: HashMap.empty(), writes: HashMap.empty(), after: Effect.void })
        const result = yield* Effect.provideService(prepare, current, { owner: storage, ref })
        const batch = yield* Ref.get(ref)
        if (batch.failure) return yield* Effect.fail(batch.failure)
        // Recheck admission after all suspending preparation, including retries.
        // A read-only snapshot is interruptible. A submitted write must finish
        // acknowledgement and local publication together.
        if (isOpen && !isOpen()) return rejected()
        const submit = storage.commit({ checks: batch.checks, writes: batch.writes, advance: batch.advance }).pipe(
          Effect.tap((ok) => (ok ? batch.after : Effect.void)),
          Effect.tapError(report),
        )
        const accepted = yield* HashMap.size(batch.writes) ? Effect.uninterruptible(submit) : submit
        if (accepted) return result
        if (!retry || attempt === 3) return rejected()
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
    const value = yield* storage.read(key).pipe(
      Effect.tapError((failure) =>
        Effect.andThen(
          Ref.update(ref, (s) => ({ ...s, failure })),
          report(failure),
        ),
      ),
    )
    yield* Ref.update(ref, (s) => ({ ...s, checks: HashMap.set(s.checks, key, value) }))
    return Option.fromUndefinedOr(value)
  })
  const stage = (key: DataKey, value?: string) =>
    Effect.flatMap(active, (ref) =>
      ref
        ? Ref.update(ref, (s) => ({ ...s, writes: HashMap.set(s.writes, key, value) }))
        : Effect.die("Atomic storage write outside publication"),
    )
  const advance = (key: DataKey) =>
    Effect.flatMap(active, (ref) =>
      ref ? Ref.update(ref, (s) => ({ ...s, advance: key })) : Effect.die("Expiry outside publication"),
    )
  return {
    [transactions]: { run, afterCommit, advance },
    get,
    set: stage,
    remove: stage,
    changes: Effect.succeed(Stream.empty),
  }
}

export const adapter = /*#__PURE__*/ Layer.effect(CacheStorage, Effect.map(AtomicStorage, bridge))
