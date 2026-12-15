import { Array as Arr, Boolean as Bool, Context, Effect, HashMap, Layer, MutableRef, PubSub, Ref } from "effect"
import { dependentsOf, familyDependents, retainedInputs, visibleReads } from "./Dependencies"
import { carryOperation } from "../../core/journal/OperationEnvelope"
import type { ExpiryBatch } from "../../core/cache/CacheContract"
import { SessionEntries } from "./Entries"
import { SessionInputs } from "./Inputs"
import { expiryNames, SessionStorage } from "./Durable"
import type * as Durable from "./Durable"
import { expiredEntry, touchedAt, touching, withEntry } from "./State"
import type { State } from "./State"

// What makes a key old: an expiry the app asks for, and what follows from a write,
// whatever was built from what changed.

type Storage = Pick<
  Durable.Storage,
  "version" | "nextVersion" | "setVersion" | "unstore" | "nextEpoch" | "setEpoch" | "expired"
>

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const entries = yield* SessionEntries
  const durable: Storage = yield* SessionStorage
  const { batches } = yield* SessionInputs
  const { state, retained, exclusively, serially, whileOpen } = entries
  const { version, nextVersion, setVersion, unstore } = durable

  /** Explicit expiry also restarts a load in flight. A dependent's obsolete value
   * expires, but its current load validates its own dependency revisions. Callers
   * hold all commit permits across the entire invalidation batch. */
  const expireLocked = Effect.fn("Store.expire")(function* (names: ReadonlyArray<string>, cause: ExpiryBatch["cause"]) {
    const wanted = new Set(names)
    const matching = (s: State) =>
      [...s.entries]
        .filter(([key, entry]) => [...expiryNames(key, entry.tags)].some((dep) => wanted.has(dep)))
        .map(([key]) => key)
    const current = yield* Ref.get(state)
    const direct = new Set([...wanted, ...matching(current)])
    // All of these keys will receive new versions. Retire transitive dependents
    // in the same batch, including those whose value is on disk.
    const active = retainedInputs(current, retained)
    const keys = dependentsOf(current, [...direct, ...familyDependents(current, direct, active, true)], active)
    const markers = yield* Effect.forEach(wanted, (name) =>
      Effect.map(durable.nextEpoch(name), (v) => [name, v] as const),
    )
    const revisions = yield* Effect.forEach(keys, (name) =>
      Effect.map(nextVersion(name), ({ token }) => [name, token] as const),
    )
    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        // The storage's expiry token moves before the epochs, and again after them: what
        // other sessions over it hold of these names checks its epochs again, and a load
        // of theirs that began before this expiry did sees it began since.
        if (markers.length > 0) yield* durable.expired
        yield* Effect.forEach(markers, ([name, revision]) => durable.setEpoch(name, revision), { discard: true })
        if (markers.length > 0) yield* durable.expired
        yield* Effect.forEach(
          revisions,
          ([name, revision]) => Effect.andThen(setVersion(name, revision), unstore(name)),
          { discard: true },
        )
        // A load can start during the storage I/O. Mark it too before releasing
        // the commit lock; its answer must observe this expiry.
        const hit = yield* Ref.modify(state, (s) => {
          const hits = matching(s)
          const affected = new Set([...keys, ...hits])
          const next = Bool.match(cause === "explicit", {
            onTrue: () => touching(s, [...wanted, ...hits]),
            onFalse: () => s,
          })
          const forgotten = {
            ...next,
            builtFrom: HashMap.removeMany(s.builtFrom, affected),
            queryFamilies: HashMap.removeMany(s.queryFamilies, affected),
          }
          return [
            hits,
            Arr.reduce(
              [...affected].filter((key) => HashMap.has(s.entries, key)),
              forgotten,
              (next, name) => withEntry(next, name, expiredEntry),
            ),
          ] as const
        })
        // What was asked for too, held or not: what was built from it must hear. In one
        // batch: who follows them hears what one expiry made old together.
        const affectedKeys = [...new Set([...hit, ...keys])]
        yield* whileOpen(PubSub.publish(batches, carryOperation({ keys: affectedKeys, cause })))
        return hit
      }),
    )
  })

  /** Complete invalidation before a writer acknowledges its change. Subscribers can
   * redraw asynchronously, while a following get/peek already sees it. */
  const reconcile = (names: ReadonlyArray<string>) =>
    Effect.suspend(() => {
      const before = Ref.getUnsafe(state)
      if (
        !HashMap.size(before.queryFamilies) &&
        ![...before.builtFrom].some(([, reads]) => names.some((name) => reads.has(name)))
      )
        return Effect.void
      return exclusively(
        Effect.gen(function* () {
          const current = yield* Ref.get(state)
          const versions = new Map(
            yield* Effect.forEach(names, (name) => Effect.map(version(name), (v) => [name, v] as const)),
          )
          const active = retainedInputs(current, retained)
          const obsolete = [...current.builtFrom]
            .filter(([key]) =>
              [...visibleReads(current, key, active)].some(([dep, v]) => versions.has(dep) && versions.get(dep) !== v),
            )
            .map(([key]) => key)
          const affected = [...obsolete, ...familyDependents(current, names, active, false)]
          if (affected.length) yield* expireLocked(affected, "dependency")
        }),
      )
    })

  /** A change to one key under its lock, reconciled after the lock is released,
   * including when a writer is interrupted after its first external write.
   * Independent keys can still commit together. */
  const mutating =
    (name: string, derived = false) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.suspend(() => {
        const changed = MutableRef.make(false)
        const operation = serially(
          name,
          derived,
        )(
          Effect.suspend(() => {
            const before = Ref.getUnsafe(state)
            return Effect.ensuring(
              effect,
              Effect.sync(() => {
                MutableRef.set(changed, touchedAt(before, name) !== touchedAt(Ref.getUnsafe(state), name))
              }),
            )
          }),
        )
        return Effect.ensuring(
          operation,
          Effect.suspend(() =>
            Bool.match(MutableRef.get(changed), { onTrue: () => reconcile([name]), onFalse: () => Effect.void }),
          ),
        )
      })

  /** Expires names as the app asked, all commits held. */
  const expire = (names: ReadonlyArray<string>) => exclusively(expireLocked(names, "explicit"))

  return { expireLocked, expire, mutating }
})

export type Expiry = Effect.Success<typeof make>

export class SessionExpiry
  extends /*#__PURE__*/ Context.Service<SessionExpiry, Expiry>()("adeptus/cache/SessionExpiry") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionExpiry, make)
