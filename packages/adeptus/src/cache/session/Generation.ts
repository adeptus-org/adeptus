import { Context, Effect, HashMap, Layer, Option, PubSub, Ref } from "effect"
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
import * as Expiry from "./Expiry"
import * as Heard from "./Heard"
import { fits } from "../../core/cache/CacheKey"
import { ending, remaining } from "./Held"
import * as Landings from "./Landings"
import * as Lookups from "./Lookups"
import * as Mutations from "./Mutations"
import * as Starts from "./Starts"
import * as Durable from "./Durable"
import { entryOf, touchedAt, withReads } from "./State"
import * as Writes from "./Writes"
import { executionOf, stamp } from "../../core/loads/Execution"
import { transferOperation } from "../../core/journal/OperationEnvelope"
import { SessionInputs, type Retention } from "./Inputs"

// One session's cache, put together over its part of the storage port (`Durable`): its
// entries in memory (`Entries`) and what forgets them (`Collection`, and `Heard` for
// what another writer changed), their contracts (`Contracts`), reads (`Lookups`), load
// answers (`Landings`, against what the storage said as each began: `Starts`), writes
// (`Writes`, `Mutations`) and expiries (`Expiry`). Each is a service of the session,
// read from its requirements and built by its layer here and only here: one can be
// taken out or replaced without touching the ones that use it.

interface Services {
  readonly clock: Clock.Clock
  /** The storage port the session keeps what outlives memory in. */
  readonly storage: CacheStorageShape
  readonly random: Random.Random
  readonly consumers: ReadonlySet<(key: string) => boolean>
  readonly changed: PubSub.PubSub<string>
  readonly batches: PubSub.PubSub<ExpiryBatch>
  /** The loads in flight of this session: what keeps an entry from being collected. */
  readonly loads: () => Pick<LoadSession, "loading" | "size">
  /** How long what nothing uses is kept, and whether it leaves the storage then. */
  readonly retention: Retention
}

/** One session's cache: what a read goes through, what the app does to it, and what
 * a test may inspect of it (`dependencies`). */
export type Generation = CacheSession &
  Omit<CacheShape, "current" | "rotate" | "changes" | "expirations" | "retainWhile"> & {
    readonly dependencies: (key: string) => Effect.Effect<ReadonlyArray<string>>
    readonly dependOn: (key: string, reads: ReadonlyMap<string, string>) => Effect.Effect<void>
  }

/** Owns the mutable entries, locks and fibers of one session until its Scope closes. */
export const open = /*#__PURE__*/ Effect.fnUntraced(function* (
  identity: string,
  { clock, storage, random, consumers, changed, batches, loads, retention }: Services,
): Effect.fn.Return<Generation, never, Scope.Scope> {
  const session = yield* Layer.build(
    Layer.mergeAll(Lookups.layer, Mutations.layer, Landings.layer, Collection.layer, Heard.layer).pipe(
      Layer.provideMerge(Layer.mergeAll(Writes.layer, Contracts.layer, Expiry.layer, Starts.layer)),
      Layer.provideMerge(Entries.layer),
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.succeed(SessionInputs, { clock, consumers, changed, batches, loads, retention }),
          Durable.layer(identity, storage, clock, random),
        ),
      ),
    ),
  )
  const durable = Context.get(session, Durable.SessionStorage)
  const entries = Context.get(session, Entries.SessionEntries)
  const { state, now, used, peekEntry, entryNow, readsOf, readsCurrent, reading, exclusively } = entries
  const contracts = Context.get(session, Contracts.SessionContracts)
  const expiry = Context.get(session, Expiry.SessionExpiry)
  const { commit: commitLoad } = Context.get(session, Landings.SessionLandings)
  const { lookup } = Context.get(session, Lookups.SessionLookups)
  const mutations = Context.get(session, Mutations.SessionMutations)

  return {
    claim: contracts.bind,
    isCurrent: (key, expected) => {
      const entry = peekEntry(key)
      return entry.onceVersion === expected || Option.exists(entry.held, (held) => held.version === expected)
    },
    lookup,
    begin: Context.get(session, Starts.SessionStarts).begin,
    joinable: (name) => {
      const current = Ref.getUnsafe(state)
      return entryOf(current, name).loadedFrom >= touchedAt(current, name)
    },
    // Store checked the producer's schema. Landings checks the actual owner
    // under the lock, including any claim made while this read was in flight.
    commit: (name, options, landing) =>
      expiry.committing(
        name,
        landing.reads.size > 0 || !!landing.recovered?.length,
      )(commitLoad(name, options, landing)),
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
      return yield* Option.match(held, {
        onSome: (held) => Effect.map(fits(asked, held.data), (mine) => mine && now() < held.usableUntil),
        onNone: () =>
          Option.match(asked, {
            onNone: () => Effect.succeed(false),
            onSome: (schema) =>
              Effect.map(durable.fromStore(name, schema), (stored) =>
                Option.exists(stored, (saved) => now() < saved.usableUntil),
              ),
          }),
      })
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
    revoke: mutations.revoke,
    set: mutations.set,
    update: mutations.update,
    invalidate: mutations.invalidate,
    version: durable.version,
    expire: expiry.expire,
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
        const families = Option.getOrElse(HashMap.get(s.queryFamilies, key), () => [])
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
          families: [...families],
          retained: retains(key) || retained.has(key),
          version: held.version,
        })
      }
      return result.sort((a, b) => a.key.localeCompare(b.key))
    }),
    dependentsOf: expiry.simulate,
    dependOn: (name, reads) =>
      exclusively(
        Effect.gen(function* () {
          yield* Ref.update(state, (s) => withReads(s, name, reads))
          if (!(yield* readsCurrent(reads))) yield* expiry.expireLocked([name], "dependency")
        }),
      ),
  } satisfies Generation
})
