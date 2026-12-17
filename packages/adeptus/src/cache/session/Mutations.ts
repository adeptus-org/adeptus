import { Context, Effect, Layer, Option, Ref } from "effect"
import { cacheOwner, decodeBase, fitting } from "../../core/cache/CacheKey"
import type { CacheKey } from "../../core/cache/CacheKey"
import { reservations } from "./Shipments"
import { immediate } from "../../core/cache/Reservation"
import type { CacheShape } from "../../core/cache/CachePort"
import { checkContract, claiming } from "./Contracts"
import { SessionEntries } from "./Entries"
import { SessionStorage } from "./Durable"

import { staled, touching, withEntry } from "./State"
import { SessionPublication } from "./Publication"
import { SessionWrites } from "./Writes"

// What the app, and what a server shipped, write to a key: one write at a time per
// key, each under the contract the key is held with.

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const entries = yield* SessionEntries
  const durable = yield* SessionStorage
  const writes = yield* SessionWrites
  const { currentHeld } = yield* SessionPublication
  const { state, now, entryNow, readsOf, serially } = entries
  const { write } = writes
  // One write of a key at a time: an update reads, works out and writes its value
  // (the version, memory, the storage) as one step, so two at once both count. A
  // key's lock lives while some write holds it or waits for it, and goes after.
  const set: CacheShape["mutations"]["set"] = (key, data) =>
    serially(key.name)(
      Effect.gen(function* () {
        const name = key.name
        const entry = yield* entryNow(name)
        const claim = claiming(key[cacheOwner], key.schema)
        yield* checkContract(name, entry, key[cacheOwner], key.schema)
        yield* fitting(name, claim(entry).schema, data)
        const at = now()
        const held = Option.getOrUndefined(entry.held)
        // As fresh and usable as what it replaces. Over nothing, stale at once.
        const freshUntil = Math.max(at, held?.freshUntil ?? at)
        const usableUntil = held?.usableUntil ?? Number.POSITIVE_INFINITY
        return Option.isSome(yield* write(name, data, freshUntil, usableUntil, claim, undefined, { replace: true }))
      }),
    ).pipe(Effect.withSpan("Store.set", { attributes: { key: key.name } }))

  const update = <A>(key: CacheKey<A>, change: (data: A) => A) =>
    serially(key.name)(
      Effect.gen(function* () {
        const entry = yield* entryNow(key.name)
        const owner = key[cacheOwner]
        yield* checkContract(key.name, entry, owner, key.schema)
        if (Option.isSome(entry.held) && (yield* currentHeld(key.name, entry.held.value))) {
          const held = entry.held.value
          const claim = claiming(owner, key.schema)
          const base = yield* key[decodeBase](owner, held.data)
          const next = change(base)
          yield* fitting(key.name, claim(entry).schema, next)
          return Option.isSome(
            yield* write(
              key.name,
              next,
              held.freshUntil,
              held.usableUntil,
              claim,
              readsOf(yield* Ref.get(state), key.name),
              { replace: true, condition: { _tag: "Held", held } },
            ),
          )
        }
        return false
      }),
    ).pipe(Effect.withSpan("Store.update", { attributes: { key: key.name } }))

  const reserve = reservations(entries, durable, writes)
  const adopt = immediate(reserve)

  /** Makes a key's value stale at once, held as it is. */
  const invalidate = (name: string) =>
    serially(name)(Ref.update(state, (s) => touching(withEntry(s, name, staled), [name])))

  return { set, update, adopt, reserve, invalidate }
})

export type Mutations = Effect.Success<typeof make>

export class SessionMutations
  extends /*#__PURE__*/ Context.Service<SessionMutations, Mutations>()("adeptus/cache/SessionMutations") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionMutations, make)
