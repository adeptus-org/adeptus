import { Array as Arr, Boolean as Bool, Context, Effect, HashMap, Layer, MutableRef, Ref } from "effect"
import { dependentsOf, familyDependents, retainedInputs, visibleReads } from "./Dependencies"
import { publishExpiry } from "../../core/cache/Invalidation"
import type { ExpiryBatch } from "../../core/cache/CacheContract"
import { SessionEntries } from "./Entries"
import { SessionInputs } from "./Inputs"
import { matchingKeys } from "../../core/cache/Coherence"
import { SessionStorage } from "./Durable"
import type * as Durable from "./Durable"
import { expiredEntry, touchedAt, touching, withEntry, type State } from "./State"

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
  const targetsOf = (current: State, wanted: ReadonlySet<string>) =>
    dependentsOf(current, wanted, retainedInputs(current, retained))
  const simulate = (names: ReadonlyArray<string>) =>
    Effect.map(Ref.get(state), (current) => targetsOf(current, new Set(names)).sort())

  /** Explicit expiry also restarts a load in flight. A dependent's obsolete value
   * expires, but its current load validates its own dependency revisions. Callers
   * hold all commit permits across the entire invalidation batch. */
  const expireLocked = Effect.fn("Store.expire")(function* (names: ReadonlyArray<string>, cause: ExpiryBatch["cause"]) {
    const wanted = new Set(names)
    const current = yield* Ref.get(state)
    // All of these keys will receive new versions. Retire transitive dependents
    // in the same batch, including those whose value is on disk.
    const keys = targetsOf(current, wanted)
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
          const hits = matchingKeys(wanted, s.entries)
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
        yield* whileOpen(publishExpiry(batches, affectedKeys, cause))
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
          const affected = [...obsolete, ...familyDependents(current, names, active)]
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

  return { expireLocked, expire, simulate, mutating }
})

export type Expiry = Effect.Success<typeof make>

export class SessionExpiry
  extends /*#__PURE__*/ Context.Service<SessionExpiry, Expiry>()("adeptus/cache/SessionExpiry") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionExpiry, make)
