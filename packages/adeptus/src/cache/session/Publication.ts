import { Array as Arr, Context, Effect, HashMap, Layer, Match, Option, Ref, Semaphore } from "effect"
import { DataKey } from "../../core/Ids"
import { Producing } from "../../core/loads/Execution"
import type { Producer } from "../../core/loads/Producers"
import { dependentsOf, retainedInputs, visibleReads } from "./Dependencies"
import { publishExpiry } from "../../core/cache/Invalidation"
import type { ExpiryBatch } from "../../core/cache/CacheContract"
import { SessionEntries } from "./Entries"
import { SessionInputs } from "./Inputs"
import { closesCycle, expiryNames, inputNames, matchingKeys } from "../../core/cache/Coherence"
import { SessionStarts } from "./Starts"
import { SessionStorage } from "./Durable"
import {
  entryOf,
  expiredEntry,
  touchedSince,
  touching,
  withEntry,
  withReads,
  type Entry,
  type Held,
  type State,
} from "./State"

type Cause = ExpiryBatch["cause"]
/** Publication takes facts from preparation. Only an unconditional mutation
 * may rebase on a different revision after an atomic conflict. */
export type Condition =
  | { readonly _tag: "Held"; readonly held: Held }
  | {
      readonly _tag: "Prepared"
      readonly version: string | undefined
      readonly epochs: Held["epochs"]
      readonly names: ReadonlySet<string>
      readonly localNames: Iterable<string>
      readonly queries?: ReadonlyArray<string>
      readonly tick: number
      readonly active?: () => boolean
    }

type Transition = (state: State) => State

/** The key whose new answer made others old, at the revision it wrote. */
interface Writer {
  readonly name: string
  readonly token: string
}

/** Apply a write and retire every affected projection in the same memory transition.
 * Include keys that started loading while the storage acknowledged the batch. A key
 * whose running load receives `writer`'s answer keeps what it was built from, with that
 * answer in place of the one it replaced, and follows it while it holds nothing, also
 * after that load ended without an answer: a later change to one of them still makes
 * it old. */
const retire = (
  s: State,
  wanted: ReadonlySet<string>,
  keys: ReadonlyArray<string>,
  cause: Cause,
  receivers: ReadonlyArray<string>,
  writer?: Writer,
) => {
  const affected = new Set(keys)
  const hits = matchingKeys(wanted, s.entries).filter((key) => affected.has(key))
  const direct = cause === "explicit" ? touching(s, [...wanted, ...hits]) : s
  const next = touching(direct, affected, true)
  const awaited = writer
    ? Arr.map(receivers, (key) => {
        const reads = Option.getOrElse(HashMap.get(s.builtFrom, key), () => new Map<string, string>())
        return [key, new Map([...reads, [writer.name, writer.token]])] as const
      })
    : []
  const forgotten = {
    ...next,
    builtFrom: HashMap.setMany(HashMap.removeMany(s.builtFrom, affected), awaited),
  }
  const expired = Arr.reduce(
    [...affected].filter((key) => HashMap.has(s.entries, key)),
    forgotten,
    (next, name) => withEntry(next, name, expiredEntry),
  )
  return [
    hits,
    Arr.reduce(
      receivers.filter((key) => HashMap.has(s.entries, key)),
      expired,
      (next, name) => withEntry(next, name, (entry): Entry => ({ ...entry, follows: true })),
    ),
  ] as const
}

/** The loads among `running` that `from` delivers to, directly or through each other. */
const reached = (
  from: ReadonlyArray<Producer>,
  running: ReadonlyArray<readonly [string, Producer]>,
  found: ReadonlyMap<string, Producer>,
): ReadonlyMap<string, Producer> => {
  const next = running.filter(([key, load]) => !found.has(key) && from.some((source) => source.delivers(load.fiber)))
  return next.length === 0
    ? found
    : reached(
        next.map(([, load]) => load),
        running,
        new Map([...found, ...next]),
      )
}

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const { state, retained, readsCurrent, validBase, isOpen, whileOpen, tell } = yield* SessionEntries
  const { retireProjection } = yield* SessionStarts
  const durable = yield* SessionStorage
  const { batches, loads, retention } = yield* SessionInputs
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

  /** The loads of `keys` that wait, directly or through loads in between, for the load
   * of `writer` that is writing its answer now: each has read that answer or is about
   * to, and checks what it read as it lands. Any other load may have read `writer`
   * before the change. */
  const receiving = Effect.fnUntraced(function* (writer: string, keys: ReadonlyArray<string>) {
    const execution = yield* Producing
    const source = Option.filter(yield* loads().inFlight(DataKey.make(writer)), (load) => load.execution === execution)
    const running = Arr.getSomes(
      yield* Effect.forEach(keys, (key) =>
        Effect.map(
          loads().inFlight(DataKey.make(key)),
          Option.map((load) => [key, load] as const),
        ),
      ),
    )
    return reached(Option.toArray(source), running, new Map())
  })

  /** The caller already owns the entire batch. Only explicit expiry restarts
   * an in-flight load. A replacement projection checks its own input revisions.
   * `writer` is the key whose new answer made these old, if one did. */
  const expireLocked = Effect.fn("Store.expire")(function* (
    names: ReadonlyArray<string>,
    cause: Cause,
    install?: Transition,
    writer?: Writer,
  ) {
    const wanted = new Set(names)
    const apply = install ?? ((s: State) => s)
    const current = apply(yield* Ref.get(state))
    // A local traversal serves the session and its observers. Only explicit
    // roots may seed a shared mutation. The atomic graph owns the rest.
    const indirect = (key: string) => durable.atomic && (install !== undefined || !wanted.has(key))
    const active = retainedInputs(current, retained)
    const pending = new Set([...wanted, ...matchingKeys(wanted, current.entries)])
    const affected: Array<readonly [string, Effect.Success<ReturnType<typeof durable.nextVersion>>]> = []
    // Keys that hold nothing and whose running load receives `writer`'s answer: that
    // load reads it, and checks it as it lands.
    const received: Array<string> = []
    const parents = new Map<string, Array<readonly [string, string]>>()
    for (const [key] of current.builtFrom) {
      for (const [input, revision] of visibleReads(current, key, active)) {
        const edges = parents.get(input) ?? []
        edges.push([key, revision])
        parents.set(input, edges)
      }
    }
    // Validate ownership before following any outgoing edge. A stale path
    // never contributes a vertex to the work queue of a current branch.
    for (const name of pending) {
      const revision = yield* durable.nextVersion(name, indirect(name))
      const entry = entryOf(current, name)
      const owner = entry.onceVersion ?? Option.getOrUndefined(entry.held)?.version
      const follows = owner === undefined && entry.follows === true
      if (follows && writer !== undefined && (yield* receiving(writer.name, [...pending])).has(name)) {
        received.push(name)
        continue
      }
      // A key that follows its kept inputs holds nothing, and a change that its load does
      // not receive, or one after that load ended without an answer, still makes it old.
      if (
        !(cause === "explicit" && wanted.has(name)) &&
        owner !== revision.previous &&
        (owner !== undefined || (durable.atomic && !follows))
      )
        continue
      affected.push([name, revision] as const)
      for (const input of inputNames(name)) {
        for (const [parent, expected] of parents.get(input) ?? []) {
          if (input !== name || expected === revision.previous || entryOf(current, parent).onceVersion !== undefined)
            pending.add(parent)
        }
      }
    }
    const keys = affected.map(([name]) => name)
    yield* durable.advanceEpochs(
      cause === "explicit"
        ? wanted
        : affected.map(([name]) => name).filter((name) => wanted.has(name) && !indirect(name)),
    )
    for (const [name, { previous, token }] of affected) {
      if (!indirect(name)) {
        yield* durable.setVersion(name, token)
        yield* durable.unstore(name)
      }
      if (cause === "dependency") yield* durable.afterCommit(retireProjection(name, previous, token))
    }
    return Effect.gen(function* () {
      // Every hit is among `keys`.
      const loading = writer === undefined ? undefined : yield* receiving(writer.name, keys)
      const hit = yield* Ref.modify(state, (s) => {
        const [hits, next] = retire(apply(s), wanted, keys, cause, [...received, ...(loading?.keys() ?? [])], writer)
        if (!retention.forgetsStored) return [hits, next] as const
        const stamped = affected.reduce(
          (acc, [key, { token }]) => withEntry(acc, key, (entry) => ({ ...entry, revision: token })),
          next,
        )
        return [hits, { ...stamped, clock: stamped.clock + 1 }] as const
      })
      const expired = [...new Set([...hit, ...keys])]
      const after = yield* Ref.get(state)
      const known = new Set(expired.filter((key) => entryOf(after, key).known))
      yield* whileOpen(publishExpiry(batches, expired, cause, names, { before: loads().pending(), known, loading }))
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
            inputNames(name).some((input) => HashMap.some(s.builtFrom, (reads) => reads.has(input))) ||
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
  const publish = Effect.fnUntraced(function* (
    name: string,
    { previous, token }: { readonly previous: string; readonly token: string },
    replacement: boolean,
    install: Transition,
  ) {
    const current = yield* Ref.get(state)
    const active = retainedInputs(current, retained)
    const obsolete: string[] = []
    const inputs = inputNames(name)
    for (const [key] of current.builtFrom) {
      const reads = visibleReads(current, key, active)
      if (
        key !== name &&
        inputs.some(
          (input) =>
            reads.has(input) &&
            (input !== name || reads.get(input) === previous || entryOf(current, key).onceVersion !== undefined),
        )
      )
        obsolete.push(key)
    }
    if (replacement) {
      for (const [key, entry] of current.entries) {
        // A private revision can still carry a tag after its payload leaves memory.
        if (key === name || !entry.tags.has(name)) continue
        if (
          entry.onceVersion !== undefined ||
          Option.isSome(entry.held) ||
          (retention.forgetsStored && entry.revision !== undefined)
        )
          obsolete.push(key)
      }
    }
    const apply = obsolete.length
      ? yield* expireLocked(obsolete, "dependency", install, { name, token })
      : Ref.update(state, install)
    yield* durable.afterCommit(Effect.andThen(apply, tell(name)))
  })

  /** All writers use the same acceptance point. Only storage and bookkeeping
   * remain here. No user codec or transformation runs under a publication permit. */
  const commit = <A>(
    name: string,
    change: {
      readonly reads: ReadonlyMap<string, string>
      readonly tags: ReadonlySet<string>
      readonly replace?: boolean
      readonly condition?: Condition | undefined
      readonly persist: (
        revision: Effect.Success<ReturnType<typeof durable.nextVersion>>,
        stamps: Readonly<Record<string, string>>,
      ) => Effect.Effect<readonly [A, (entry: Entry) => Entry]>
    },
  ) => {
    const { reads, tags, condition, replace = false } = change
    if (reads.size && !retention.forgetsStored && inputNames(name).some((key) => reads.has(key)))
      return Effect.succeed(Option.none<A>())
    const active = condition?._tag === "Prepared" && condition.active ? condition.active : isOpen
    // Validate the proof itself. The final value may declare only additional tags.
    const names = condition?._tag === "Prepared" ? condition.names : expiryNames(name, tags)
    const valid = condition
      ? Match.valueTags(condition, {
          Held: ({ held }) => validBase(name, held),
          Prepared: (proof) =>
            Effect.gen(function* () {
              const current = yield* Ref.get(state)
              if (proof.version === undefined || touchedSince(current, proof.localNames, proof.tick, proof.queries))
                return false
              return yield* durable.checked(name, { version: proof.version, epochs: proof.epochs }, names, reads)
            }),
        })
      : Effect.succeed(true)
    return publishing(
      name,
      !!(reads.size || tags.size),
      replace,
      durable.transact(
        Effect.gen(function* () {
          const observed = condition?._tag === "Prepared" ? condition.epochs : yield* durable.epochsOf(names)
          const revision = yield* durable.nextVersion(name)
          if (reads.size && retention.forgetsStored) {
            const s = yield* Ref.get(state)
            const activeInputs = retainedInputs(s, retained)
            if (
              closesCycle(name, reads.keys(), HashMap.keys(s.entries), (key) =>
                visibleReads(s, key, activeInputs).keys(),
              )
            )
              return Option.none<A>()
          }
          if (!condition && durable.atomic && reads.size && !(yield* durable.storedReadsCurrent(reads, name)))
            return Option.none<A>()
          if (!(yield* valid) || !active()) return Option.none<A>()
          const stage = Effect.gen(function* () {
            const stamps =
              replace && !retention.forgetsStored
                ? { ...observed, ...(yield* durable.advanceEpochs([name])) }
                : observed
            yield* durable.setVersion(name, revision.token, { epochs: stamps, tags: [...tags], reads: [...reads] })
            const [result, update] = yield* change.persist(revision, stamps)
            yield* publish(name, revision, replace, (s) =>
              touching(
                withEntry(withReads(s, name, reads), name, (entry) => ({
                  ...update(entry),
                  revision: revision.token,
                })),
                [name],
              ),
            )
            return Option.some(result)
          })
          // Plain stores start writing immediately. Atomic adapters only stage
          // text here and mask interruption at the backend commit.
          return yield* durable.atomic ? stage : Effect.uninterruptible(stage)
        }),
        Option.none<A>,
        replace && !condition,
        active,
      ),
    )
  }

  // Keep the graph walk and retries interruptible. The transaction owns
  // both the durable commit and the local transition that reports its hits.
  const expireBatch = Effect.fnUntraced(function* (names: ReadonlyArray<string>, cause: Cause) {
    const result = yield* Ref.make(Option.none<ReadonlyArray<string>>())
    const prepare = Effect.flatMap(expireLocked(names, cause), (apply) =>
      durable.afterCommit(Effect.flatMap(apply, (hits) => Ref.set(result, Option.some(hits)))),
    )
    yield* durable.atomic ? durable.transact(prepare, () => undefined, true, isOpen) : Effect.uninterruptible(prepare)
    return yield* Ref.get(result)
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
