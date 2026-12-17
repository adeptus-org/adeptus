import { Array as Arr, Context, Effect, HashMap, Layer, Option, Ref, Semaphore } from "effect"
import { dependentsOf, familyDependents, retainedInputs, visibleReads } from "./Dependencies"
import { publishExpiry } from "../../core/cache/Invalidation"
import type { ExpiryBatch } from "../../core/cache/CacheContract"
import { SessionEntries } from "./Entries"
import { SessionInputs } from "./Inputs"
import { expiryNames, matchingKeys } from "../../core/cache/Coherence"
import { SessionStarts } from "./Starts"
import { SessionStorage } from "./Durable"
import { entryOf, expiredEntry, touching, withEntry, withReads, type Entry, type Held, type State } from "./State"

type Cause = ExpiryBatch["cause"]
type Transition = (state: State) => State

/** Apply a write and retire every affected projection in the same memory transition.
 * Include keys that started loading while the storage acknowledged the batch. */
const retire = (s: State, wanted: ReadonlySet<string>, keys: ReadonlyArray<string>, cause: Cause) => {
  const hits = matchingKeys(wanted, s.entries)
  const affected = new Set([...keys, ...hits])
  const next = cause === "explicit" ? touching(s, [...wanted, ...hits]) : s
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
}

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const { state, retained, readsCurrent, validBase, isOpen, whileOpen, tell } = yield* SessionEntries
  const { retireProjection } = yield* SessionStarts
  const durable = yield* SessionStorage
  const { batches, retention } = yield* SessionInputs
  // No inherited ownership. A queued batch stops new independent writers at
  // admission until earlier writers finish. withPermits owns interruption cleanup.
  const admission = yield* Semaphore.make(1)
  const capacity = Number.MAX_SAFE_INTEGER
  const permits = yield* Semaphore.make(capacity)
  const batch = <A, E, R>(self: Effect.Effect<A, E, R>) => admission.withPermit(permits.withPermits(capacity)(self))
  const single = <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.andThen(admission.withPermit(Effect.void), permits.withPermit(self))

  /** A storage check can see a new token before its local batch has finished.
   * Only eviction needs to wait. Never discard a replacement that won meanwhile. */
  const currentHeld = Effect.fnUntraced(function* (name: string, held: Held) {
    if (yield* validBase(name, held)) return true
    yield* batch(
      Ref.update(state, (s) =>
        Option.getOrUndefined(entryOf(s, name).held) === held ? withEntry(s, name, expiredEntry) : s,
      ),
    )
    return false
  })

  const targetsOf = (current: State, wanted: ReadonlySet<string>) =>
    dependentsOf(current, wanted, retainedInputs(current, retained))
  const simulate = (names: ReadonlyArray<string>) =>
    Effect.map(Ref.get(state), (current) => targetsOf(current, new Set(names)).sort())

  /** The caller already owns the entire batch. Only explicit expiry restarts
   * an in-flight load. A replacement projection checks its own input revisions. */
  const expireLocked = Effect.fn("Store.expire")(function* (
    names: ReadonlyArray<string>,
    cause: Cause,
    install: Transition = (s) => s,
  ) {
    const wanted = new Set(names)
    const current = install(yield* Ref.get(state))
    const keys = targetsOf(current, wanted)
    const revisions = yield* Effect.forEach(keys, (name) =>
      Effect.map(durable.nextVersion(name), (revision) => [name, revision] as const),
    )
    // Local edges only describe the revision that installed them. A remote
    // replacement can already be independent of the retired input.
    const affected = durable.atomic
      ? revisions.filter(([name, { previous }]) => {
          if (cause === "explicit" && wanted.has(name)) return true
          const entry = entryOf(current, name)
          return (entry.onceVersion ?? Option.getOrUndefined(entry.held)?.version) === previous
        })
      : revisions
    yield* durable.advanceEpochs(
      cause === "explicit" ? wanted : affected.map(([name]) => name).filter((name) => wanted.has(name)),
    )
    for (const [name, { previous, token }] of affected) {
      yield* durable.setVersion(name, token)
      if (cause === "dependency") yield* durable.afterCommit(retireProjection(name, previous, token))
      yield* durable.unstore(name)
    }
    return Effect.gen(function* () {
      const hit = yield* Ref.modify(state, (s) => retire(install(s), wanted, keys, cause))
      yield* whileOpen(publishExpiry(batches, [...new Set([...hit, ...keys])], cause))
      return hit
    })
  })

  /** Only graph changes need a batch. Check for observers after admission, since
   * a queued projection may just have installed a new edge. Release the single
   * permit before queuing a batch. No storage effect runs twice. */
  const publishing = <A, E>(name: string, graph: boolean, replacement: boolean, effect: Effect.Effect<A, E>) => {
    if (graph) return batch(effect)
    return Effect.flatMap(
      single(
        Effect.gen(function* () {
          const s = yield* Ref.get(state)
          if (
            HashMap.size(s.queryFamilies) ||
            HashMap.some(s.builtFrom, (reads) => reads.has(name)) ||
            (replacement && HashMap.some(s.entries, (entry) => entry.tags.has(name)))
          )
            return Option.none<A>()
          return Option.some(yield* effect)
        }),
      ),
      (result) => (Option.isSome(result) ? Effect.succeed(result.value) : batch(effect)),
    )
  }

  /** Publish after persistence. Changes and expiry events observe the same state. */
  const publish = Effect.fnUntraced(function* (name: string, token: string, replacement: boolean, install: Transition) {
    const current = yield* Ref.get(state)
    const active = retainedInputs(current, retained)
    const obsolete = familyDependents(current, [name], active)
    for (const [key] of current.builtFrom) {
      const expected = visibleReads(current, key, active).get(name)
      if (key !== name && expected !== undefined && expected !== token) obsolete.push(key)
    }
    if (replacement) {
      for (const [key, entry] of current.entries) {
        if (key !== name && entry.tags.has(name) && (entry.onceVersion !== undefined || Option.isSome(entry.held)))
          obsolete.push(key)
      }
    }
    const apply = obsolete.length ? yield* expireLocked(obsolete, "dependency", install) : Ref.update(state, install)
    yield* durable.afterCommit(Effect.andThen(apply, tell(name)))
  })

  /** All writers use the same acceptance point. Only storage and bookkeeping
   * remain here. No user codec or transformation runs under a publication permit. */
  const commit = <A>(
    name: string,
    change: {
      readonly reads: ReadonlyMap<string, string>
      readonly families: ReadonlyArray<string>
      readonly tags: ReadonlySet<string>
      readonly replace?: boolean
      readonly ifCurrent?: Effect.Effect<boolean> | undefined
      readonly epochs?: Readonly<Record<string, string>> | undefined
      readonly persist: (
        revision: Effect.Success<ReturnType<typeof durable.nextVersion>>,
        stamps: Readonly<Record<string, string>>,
      ) => Effect.Effect<readonly [A, (entry: Entry) => Entry]>
    },
  ) => {
    const { reads, families, tags, replace = false } = change
    return publishing(
      name,
      !!(reads.size || families.length || tags.size),
      replace,
      durable.transact(
        Effect.gen(function* () {
          const observed = change.epochs ?? (yield* durable.epochsOf(expiryNames(name, tags)))
          const revision = yield* durable.nextVersion(name)
          if (durable.atomic && reads.size && !(yield* durable.storedReadsCurrent(reads))) return Option.none<A>()
          if ((change.ifCurrent && !(yield* change.ifCurrent)) || !isOpen()) return Option.none<A>()
          const stage = Effect.gen(function* () {
            const stamps =
              replace && !retention.forgetsStored
                ? { ...observed, ...(yield* durable.advanceEpochs([name])) }
                : observed
            yield* durable.setVersion(name, revision.token, { epochs: stamps, tags: [...tags], reads: [...reads] })
            const [result, update] = yield* change.persist(revision, stamps)
            yield* publish(name, revision.token, replace, (s) =>
              touching(withEntry(withReads(s, name, reads, families), name, update), [name]),
            )
            return Option.some(result)
          })
          // Plain stores start writing immediately. Atomic adapters only stage
          // text here and mask interruption at the backend commit.
          return yield* durable.atomic ? stage : Effect.uninterruptible(stage)
        }),
        Option.none<A>,
        replace && !change.ifCurrent,
        isOpen,
      ),
    )
  }

  const expireBatch = (names: ReadonlyArray<string>, cause: Cause) =>
    Effect.uninterruptibleMask((restore) => {
      const prepare = Effect.map(expireLocked(names, cause), Effect.asSome)
      return Effect.flatten(
        durable.transact(durable.atomic ? restore(prepare) : prepare, () => Effect.succeedNone, true, isOpen),
      )
    })
  const expire = (names: ReadonlyArray<string>) => batch(expireBatch(names, "explicit"))
  const dependOn = (name: string, reads: ReadonlyMap<string, string>) =>
    batch(
      Effect.gen(function* () {
        if (!(yield* readsCurrent(reads))) return yield* Effect.ignore(expireBatch([name], "dependency"))
        yield* Ref.update(state, (s) => withReads(s, name, reads))
      }),
    )

  return { commit, expire, simulate, dependOn, currentHeld, install: batch }
})

export type Publication = Effect.Success<typeof make>

export class SessionPublication
  extends /*#__PURE__*/ Context.Service<SessionPublication, Publication>()("adeptus/cache/SessionPublication") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionPublication, make)
