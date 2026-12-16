import { Context, Effect, Layer, Option, Ref } from "effect"
import { cacheOwner, contractMismatch, decodeBase, fitting } from "../../core/cache/CacheKey"
import type { CacheKey } from "../../core/cache/CacheKey"
import type { CacheShape } from "../../core/cache/CachePort"
import { checkContract, claiming } from "./Contracts"
import { SessionEntries } from "./Entries"
import { SessionExpiry } from "./Expiry"
import type { Expiry } from "./Expiry"
import { SessionStorage } from "./Durable"
import type * as Durable from "./Durable"
import { staled, touching, withEntry } from "./State"
import { SessionWrites } from "./Writes"

// What the app, and what a server shipped, write to a key: one write at a time per
// key, each under the contract the key is held with.

type Storage = Pick<Durable.Storage, "version" | "versionIs">

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const entries = yield* SessionEntries
  const durable: Storage = yield* SessionStorage
  const writes = yield* SessionWrites
  const expiry: Pick<Expiry, "committing" | "replacing"> = yield* SessionExpiry
  const { state, now, entryNow, readsOf, serially, isOpen } = entries
  const { write, revoked } = writes
  const { committing, replacing } = expiry
  const { version, versionIs } = durable

  /** The versions of the keys a shipped value was built from, as they are here. */
  const shippedReads = (keys: ReadonlyArray<string>) =>
    Effect.map(
      Effect.forEach(keys, (dep) => Effect.map(version(dep), (revision) => [dep, revision] as const)),
      (reads) => new Map(reads),
    )

  // One write of a key at a time: an update reads, works out and writes its value
  // (the version, memory, the storage) as one step, so two at once both count. A
  // key's lock lives while some write holds it or waits for it, and goes after.
  const set: CacheShape["set"] = (key, data) =>
    replacing(key.name, (replace) =>
      Effect.gen(function* () {
        const name = key.name
        const entry = yield* entryNow(name)
        const claim = claiming(key[cacheOwner], key.schema)
        yield* checkContract(name, entry, key[cacheOwner], key.schema)
        yield* fitting(name, claim(entry).schema, data)
        const at = now()
        const held = entry.held
        // As fresh, and as usable, as what it replaces was; over nothing, stale at once.
        const freshUntil = Option.match(held, { onNone: () => at, onSome: (held) => Math.max(at, held.freshUntil) })
        const usableUntil = Option.match(held, {
          onNone: () => Number.POSITIVE_INFINITY,
          onSome: (held) => held.usableUntil,
        })
        yield* write(name, data, freshUntil, usableUntil, claim, undefined, { replace })
      }),
    ).pipe(Effect.withSpan("Store.set", { attributes: { key: key.name } }))

  const update = <A>(key: CacheKey<A>, change: (data: A) => A) =>
    replacing(key.name, (replace) =>
      Effect.gen(function* () {
        const entry = yield* entryNow(key.name)
        const owner = key[cacheOwner]
        yield* checkContract(key.name, entry, owner, key.schema)
        if (Option.isSome(entry.held)) {
          const held = entry.held.value
          const claim = claiming(owner, key.schema)
          const base = yield* key[decodeBase](owner, held.data)
          const next = change(base)
          yield* fitting(key.name, claim(entry).schema, next)
          yield* write(
            key.name,
            next,
            held.freshUntil,
            held.usableUntil,
            claim,
            readsOf(yield* Ref.get(state), key.name),
            { replace },
          )
        }
      }),
    ).pipe(Effect.withSpan("Store.update", { attributes: { key: key.name } }))

  /** A value a server shipped, taken in over the version it was shipped at. */
  const adopt: CacheShape["adopt"] = (name, data, options) =>
    committing(
      name,
      !!options.builtFrom?.length,
    )(
      Effect.gen(function* () {
        // Only over the version asked for, where one is: another was written since.
        if (!(yield* versionIs(name, Option.fromUndefinedOr(options.ifVersion)))) return false
        const entry = yield* entryNow(name)
        if (
          entry.owner !== undefined &&
          (Option.isNone(entry.schema) || (options.schema && options.schema.ast !== entry.owner))
        ) {
          return yield* Effect.die(contractMismatch(name))
        }
        const schema = Option.orElse(entry.schema, () => Option.fromUndefinedOr(options.schema))
        yield* fitting(name, schema, data)
        const at = Math.min(now(), options.receivedAt ?? Number.POSITIVE_INFINITY)
        const { freshFor, usableFor } = options.lifetime
        const usableUntil = Option.match(Option.fromNullOr(usableFor), {
          onNone: () => Number.POSITIVE_INFINITY,
          onSome: (usableFor) => at + usableFor,
        })
        const reads = yield* shippedReads(options.builtFrom ?? [])
        yield* write(
          name,
          data,
          at + freshFor,
          usableUntil,
          (current) => ({
            ...current,
            schema,
            storesValue: current.storesValue || options.schema !== undefined,
            tags: new Set(options.tags ?? current.tags),
          }),
          reads,
        )
        return true
      }).pipe(Effect.withSpan("Store.adopt", { attributes: { key: name } })),
    )

  /** A `no-store` answer a server shipped, marked over the version it was shipped at. */
  const revoke: CacheShape["revoke"] = (name, ifVersion, observed = {}) =>
    committing(
      name,
      !!observed.keys?.length || !!observed.queries?.length,
    )(
      Effect.gen(function* () {
        const wanted = isOpen() && (yield* versionIs(name, Option.some(ifVersion)))
        if (wanted) yield* revoked(name, yield* shippedReads(observed.keys ?? []), observed.queries, observed.tags)
        return wanted
      }).pipe(Effect.withSpan("Store.revoke", { attributes: { key: name } })),
    )

  /** Makes a key's value stale at once, held as it is. */
  const invalidate = (name: string) =>
    serially(name)(Ref.update(state, (s) => touching(withEntry(s, name, staled), [name])))

  return { set, update, adopt, revoke, invalidate }
})

export type Mutations = Effect.Success<typeof make>

export class SessionMutations
  extends /*#__PURE__*/ Context.Service<SessionMutations, Mutations>()("adeptus/cache/SessionMutations") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionMutations, make)
