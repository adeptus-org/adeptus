import { Effect, Option, Ref } from "effect"
import { contractMismatch, fitting } from "../../core/cache/CacheKey"
import { expiryNames } from "../../core/cache/Coherence"
import { observations, singleUse } from "../../core/cache/Reservation"
import { queryNameOfTag, tagOf } from "../../core/query/Key"
import type { CacheShape, Reservation } from "../../core/cache/CachePort"
import type { Entries } from "./Entries"
import type { Storage } from "./Durable"
import type { Writes } from "./Writes"
import { touchedSince, withEntry } from "./State"

/** A server response can spend only the observations made by its own
 * reservation. No publication permit is held while the response travels. */
export const reservations = (entries: Entries, durable: Storage, { write, revoked }: Writes): CacheShape["reserve"] => {
  const { state, now, entryNow, serially, isOpen } = entries
  const reserve: CacheShape["reserve"] = (name, known = {}) =>
    Effect.gen(function* () {
      const snapshot = observations(known)
      const inheritTags = known.tags === undefined
      const keys = [name, ...snapshot.keys]
      const pin = (delta: 1 | -1) =>
        Ref.update(state, (s) =>
          keys.reduce(
            (next, key) =>
              withEntry(next, key, (entry) => ({ ...entry, reservations: (entry.reservations ?? 0) + delta })),
            s,
          ),
        )
      const use = yield* singleUse(pin(1), pin(-1), isOpen)
      return yield* prepare(name, snapshot, inheritTags, use).pipe(Effect.onError(() => use.close))
    })
  const prepare = Effect.fnUntraced(function* (
    name: string,
    known: ReturnType<typeof observations>,
    inheritTags: boolean,
    use: Effect.Success<ReturnType<typeof singleUse>>,
  ): Effect.fn.Return<Reservation, import("../../core/cache/CacheStorage").CacheStorageError> {
    const tick = (yield* Ref.get(state)).clock
    const inputs = known.keys
    const declared = [...known.tags, ...known.queries.map(tagOf)]
    // Family stamps belong to the current inputs. A replacement can drop
    // those edges even when it inherits the key's ordinary application tags.
    const inherited = inheritTags
      ? [...entries.peekEntry(name).tags].filter((tag) => Option.isNone(queryNameOfTag(tag)))
      : []
    const tags = [...inherited, ...declared]
    const initial = yield* durable.capture(name, expiryNames(name, tags), true)
    const reads = new Map(
      yield* Effect.forEach(inputs, (key) =>
        Effect.map(durable.observeInput(key), (revision) => [key, revision] as const),
      ),
    )
    // Late names can only be accepted with continuous evidence. An expiry
    // marker can rule out tag changes but cannot rule out an input rewrite.
    const proof = (extra: Iterable<string> = [], dependencies: ReadonlyArray<string> = [], queries = known.queries) =>
      Effect.gen(function* () {
        if (!use.active() || dependencies.some((key) => !reads.has(key))) return false
        const names = expiryNames(name, [...tags, ...extra])
        // Comparing a known set of stamps never contends on the global marker.
        const discovered = [...names].some((key) => !Object.hasOwn(initial.epochs, key))
        const latest = yield* durable.capture(name, names, false, discovered)
        if (initial.version !== latest.version) return false
        for (const key of names) {
          if (Object.hasOwn(initial.epochs, key)) {
            if (initial.epochs[key] !== latest.epochs[key]) return false
          } else if (initial.token !== latest.token && latest.epochs[key]) return false
        }
        for (const [key, revision] of reads) if ((yield* durable.observeInput(key)) !== revision) return false
        // Local invalidation can stale an input without changing its durable revision.
        const localNames = [...names, ...inputs]
        const current = yield* Ref.get(state)
        if (!use.active() || touchedSince(current, localNames, tick, queries)) return false
        return {
          _tag: "Prepared" as const,
          version: initial.version,
          epochs: latest.epochs,
          names,
          localNames,
          queries,
          tick,
          active: use.active,
        }
      })
    const adopt: Reservation["adopt"] = (data, options) =>
      use.once(
        serially(name)(
          Effect.gen(function* () {
            const adopted = new Set(options.tags ? [...declared, ...options.tags] : tags)
            const condition = yield* proof(adopted, options.builtFrom)
            if (!condition) return "Rejected" as const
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

            const published = yield* write(
              name,
              data,
              at + freshFor,
              usableUntil,
              (current) => ({
                ...current,
                schema,
                storesValue: current.storesValue || options.schema !== undefined,
                tags: adopted,
              }),
              reads,
              {
                condition,
              },
            )
            return Option.isSome(published) ? ("Stored" as const) : ("Rejected" as const)
          }).pipe(Effect.withSpan("Store.adopt", { attributes: { key: name } })),
        ),
        "Rejected" as const,
      )
    const revoke: Reservation["revoke"] = (observed = {}) =>
      use.once(
        serially(name)(
          Effect.gen(function* () {
            // A private answer creates only local invalidation subscriptions.
            // It cannot supply reusable evidence for another publication.
            const all = observations(known, observed)
            const subscriptions = new Map(reads)
            // Known inputs already have revision proofs. Treating them as new
            // expiry names would make an unrelated expiry invalidate them.
            const late = all.keys.filter((key) => !reads.has(key))
            for (const key of late) subscriptions.set(key, yield* durable.observeInput(key))
            const condition = yield* proof([...all.tags, ...late], [], all.queries)
            if (!condition) return false
            return Option.isSome(yield* revoked(name, subscriptions, all.tags, condition))
          }),
        ),
        false,
      )
    return {
      version: initial.version,
      check: Effect.suspend(() => (use.available() ? Effect.map(proof(), Boolean) : Effect.succeed(false))),
      adopt,
      revoke,
    }
  })
  return reserve
}
