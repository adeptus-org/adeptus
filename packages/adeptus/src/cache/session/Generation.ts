import { queryNameOfTag } from "../../core/query/Key"
import { Array as Arr, Context, Effect, Layer, Option, PubSub, Ref } from "effect"
import type { Scope } from "effect"
import type { Clock, Random } from "effect"
import type { CacheStorageShape } from "../../core/cache/CacheStorage"
import type { CacheEntrySnapshot, CacheSession, CacheShape } from "../../core/cache/CachePort"
import type { LoadSession } from "../../core/loads/Loads"
import type { Codec, ExpiryBatch } from "../../core/cache/CacheContract"
import * as Collection from "./Collection"
import * as Contracts from "./Contracts"
import { retainedInputs } from "./Dependencies"
import * as Entries from "./Entries"
import * as Publication from "./Publication"
import * as Restoration from "./Restoration"
import * as Heard from "./Heard"
import { fits } from "../../core/cache/CacheKey"
import { ending, remaining } from "./Held"
import * as Landings from "./Landings"
import * as Lookups from "./Lookups"
import * as Mutations from "./Mutations"
import * as Starts from "./Starts"
import * as Durable from "./Durable"
import { makeState, entryOf, touchedAt } from "./State"
import * as Writes from "./Writes"
import { executionOf, stamp } from "../../core/loads/Execution"
import { transferOperation } from "../../core/journal/OperationEnvelope"
import { SessionInputs, type Retention } from "./Inputs"

// One session's cache, put together over its part of the storage port (`Durable`): its
// entries in memory (`Entries`) and what forgets them (`Collection`, and `Heard` for
// what another writer changed), their contracts (`Contracts`), reads (`Lookups`), load
// answers (`Landings`, against what the storage said as each began: `Starts`), writes
// (`Writes`, `Mutations`) and publication (`Publication`). Each is a service of the session,
// read from its requirements and built by its layer here and only here: one can be
// taken out or replaced without touching the ones that use it.

export interface OpenStorage {
  readonly open: (identity: string, state: Ref.Ref<import("./State").State>) => Durable.Storage
  readonly restoration: typeof Restoration.layer
}

export const local: OpenStorage = {
  open: (_, state) => Durable.memory(state),
  restoration: Restoration.local,
}

export const persistent = (storage: CacheStorageShape, clock: Clock.Clock, random: Random.Random): OpenStorage => ({
  open: (identity) => Durable.open(identity, storage, clock, random),
  restoration: Layer.merge(Restoration.layer, Heard.layer),
})

interface Services {
  readonly clock: Clock.Clock
  /** The storage port the session keeps what outlives memory in. */
  readonly storage: OpenStorage
  readonly consumers: ReadonlySet<(key: string) => boolean>
  readonly changed: PubSub.PubSub<string>
  readonly batches: PubSub.PubSub<ExpiryBatch>
  /** The loads in flight of this session: what keeps an entry from being collected. */
  readonly loads: () => Pick<LoadSession, "loading" | "inFlight" | "pending" | "size">
  /** How long what nothing uses is kept, and whether it leaves the storage then. */
  readonly retention: Retention
}

/** One session's cache: what a read goes through, what the app does to it, and what
 * a test may inspect of it (`dependencies`). */
export type Generation = CacheSession &
  Omit<CacheShape, "current" | "rotate" | "set" | "update" | "expire" | "changes" | "expirations" | "retainWhile"> & {
    readonly dependencies: (key: string) => Effect.Effect<ReadonlyArray<string>>
    readonly dependOn: (key: string, reads: ReadonlyMap<string, string>) => Effect.Effect<void>
  }

/** Owns the mutable entries, locks and fibers of one session until its Scope closes. */
export const open = /*#__PURE__*/ Effect.fnUntraced(function* (
  identity: string,
  { clock, storage, consumers, changed, batches, loads, retention }: Services,
): Effect.fn.Return<Generation, never, Scope.Scope> {
  const local = yield* makeState()
  const session = yield* Layer.build(
    Layer.mergeAll(Mutations.layer, Landings.layer, Collection.layer).pipe(
      Layer.provideMerge(Lookups.layer),
      Layer.provide(storage.restoration),
      Layer.provideMerge(Layer.mergeAll(Writes.layer, Contracts.layer)),
      Layer.provideMerge(Publication.layer),
      Layer.provideMerge(Starts.layer),
      Layer.provideMerge(Entries.layer),
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.succeed(SessionInputs, { state: local, clock, consumers, changed, batches, loads, retention }),
          Layer.succeed(Durable.SessionStorage, storage.open(identity, local)),
        ),
      ),
    ),
  )
  const durable = Context.get(session, Durable.SessionStorage)
  const entries = Context.get(session, Entries.SessionEntries)
  const { state, now, used, peekEntry, entryNow, readsOf, reading, serially } = entries
  const contracts = Context.get(session, Contracts.SessionContracts)
  const publication = Context.get(session, Publication.SessionPublication)
  const { commit: commitLoad } = Context.get(session, Landings.SessionLandings)
  const { lookup } = Context.get(session, Lookups.SessionLookups)
  const mutations = Context.get(session, Mutations.SessionMutations)
  const isCurrent = (key: string, expected: string) => {
    const entry = peekEntry(key)
    return entry.onceVersion === expected || Option.exists(entry.held, (held) => held.version === expected)
  }

  return {
    claim: contracts.bind,
    isCurrent,
    replaced: (key, version) => {
      const entry = peekEntry(key)
      const latest = entry.onceVersion ?? Option.getOrUndefined(entry.held)?.version
      return latest !== undefined && latest !== version
    },
    // A storage that cannot say leaves memory's word: refused, the answer would be read
    // again at every refresh for as long as the storage fails.
    confirm: (key, expected) =>
      durable
        .transact(durable.storedReadsCurrent([[key, expected]], ""), () => false)
        .pipe(
          Effect.orElseSucceed(() => true),
          Effect.map((stored) => stored && isCurrent(key, expected)),
        ),
    lookup,
    begin: Context.get(session, Starts.SessionStarts).begin,
    joinable: (name) => {
      const current = Ref.getUnsafe(state)
      return entryOf(current, name).loadedFrom >= touchedAt(current, name)
    },
    // Store checked the producer's schema. Landings checks the actual owner
    // under the lock, including any claim made while this read was in flight.
    commit: (name, options, landing) => serially(name)(commitLoad(name, options, landing)),
    reading,
    peek: (name) => {
      const held = peekEntry(name).held
      if (Option.isSome(held)) used(name)
      const at = now()
      return Option.map(
        Option.filter(held, (held) => at < held.usableUntil),
        (held) =>
          stamp(
            transferOperation(held, { data: held.data, stale: at >= held.freshUntil, lifetime: remaining(held, at) }),
            executionOf(held),
          ),
      )
    },
    knows: (name) => peekEntry(name).known,
    holds: Effect.fn("Store.holds")(function* (name: string, schema?: Codec) {
      const asked = Option.fromNullishOr(schema)
      const held = (yield* entryNow(name)).held
      if (
        Option.isSome(held) &&
        (yield* publication.currentHeld(name, held.value).pipe(Effect.orElseSucceed(() => false)))
      ) {
        return (yield* fits(asked, held.value.data)) && now() < held.value.usableUntil
      }
      if (!schema) return false
      return Option.exists(yield* durable.fromStore(name, schema), (saved) => now() < saved.usableUntil)
    }),
    snapshot: (name, data) => {
      const entry = peekEntry(name)
      return Option.map(
        Option.filter(entry.held, (held) => Object.is(data, held.data) && now() < held.usableUntil),
        (held) => ({
          version: held.version,
          usableUntil: Option.getOrNull(ending(held.usableUntil)),
          epochs: held.epochs,
        }),
      )
    },
    adopt: mutations.adopt,
    reserve: mutations.reserve,
    mutations: { set: mutations.set, update: mutations.update, expire: publication.expire },
    invalidate: mutations.invalidate,
    version: durable.version,
    dependencies: (name) => Effect.map(Ref.get(state), (s) => [...readsOf(s, name).keys()]),
    inspect: Effect.map(Ref.get(state), (s): ReadonlyArray<CacheEntrySnapshot> => {
      const at = now()
      const retains = (key: string) => {
        for (const consumer of consumers) if (consumer(key)) return true
        return false
      }
      const retained = retainedInputs(s, retains)
      const active = new Set<string>()
      for (const [key] of s.entries) if (retains(key) || retained.has(key)) active.add(key)
      const reverse = new Map<string, Array<string>>()
      for (const [parent, reads] of s.builtFrom) {
        for (const child of reads.keys()) {
          const list = reverse.get(child)
          if (list) list.push(parent)
          else reverse.set(child, [parent])
        }
      }
      const result: Array<CacheEntrySnapshot> = []
      for (const [key, entry] of s.entries) {
        if (Option.isNone(entry.held)) continue
        const held = entry.held.value
        if (at >= held.usableUntil) continue
        const left = remaining(held, at)
        const builtFrom = [...readsOf(s, key).keys()]
        const families = Arr.getSomes(builtFrom.map(queryNameOfTag))
        result.push({
          key,
          stale: at >= held.freshUntil,
          freshLeftMillis: Number.isFinite(left.freshFor) ? Math.max(0, Math.round(left.freshFor)) : 86_400_000,
          usableLeftMillis:
            left.usableFor === null || !Number.isFinite(left.usableFor)
              ? null
              : Math.max(0, Math.round(left.usableFor)),
          builtFrom,
          dependents: reverse.get(key) ?? [],
          families,
          retained: retains(key) || retained.has(key),
          version: held.version,
        })
      }
      return result.sort((a, b) => a.key.localeCompare(b.key))
    }),
    dependentsOf: publication.simulate,
    dependOn: publication.dependOn,
  } satisfies Generation
})
