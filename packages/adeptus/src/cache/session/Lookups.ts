import { Boolean as Bool, Context, Effect, Layer, Match, Option, Ref } from "effect"
import { expiryNames } from "../../core/cache/Coherence"
import { cacheOwner, fits } from "../../core/cache/CacheKey"
import { Lookup, type VersionedRead } from "../../core/cache/Cache"
import type { Codec, ReadOptions } from "../../core/cache/CacheContract"
import { SessionEntries } from "./Entries"
import { SessionContracts } from "./Contracts"
import { readHeld } from "./Held"
import { SessionStorage } from "./Durable"
import type * as Durable from "./Durable"
import { entryOf, expiredEntry, heldOf, holding, noReads, touchedSince, withEntry, withReads } from "./State"
import type { Held } from "./State"

// What a read finds before it loads: memory, or what the storage kept, put in memory.

type Storage = Pick<
  Durable.Storage,
  "epochsOf" | "version" | "versionIs" | "storedReadsCurrent" | "currentEpochs" | "expiries" | "fromStore"
>

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const entries = yield* SessionEntries
  const durable: Storage = yield* SessionStorage
  const { checkReader } = yield* SessionContracts
  const { state, now, used, serially, peekEntry, entryNow, answering, builtFromOf } = entries
  const { versionIs, fromStore } = durable

  /** Whether what the storage kept is still what it says now: no write of the key, no
   * expiry of a name or tag that makes it old, and nothing it was built from changed. */
  const stillCurrent = (name: string, saved: Durable.Timed, tags: Iterable<string>) =>
    Effect.gen(function* () {
      return (
        (yield* durable.currentEpochs(name, tags, saved.epochs ?? {})) &&
        (yield* versionIs(name, Option.fromUndefinedOr(saved.version))) &&
        (yield* durable.storedReadsCurrent(saved.reads ?? []))
      )
    })

  /** The storage's expiry token each held value's epochs were last found current at.
   * Weak: a value memory let go of takes its check with it. */
  const checkedAt = new WeakMap<Held, string>()

  /** Whether what memory holds of a key is still current with the storage's expiries:
   * another writer over it (another tab, another instance) takes none of this
   * session's locks, so an expiry it finished only shows in the storage. Its epochs are
   * read only when an expiry was written since they were last found current; made old,
   * memory lets go of it. */
  const stillHeld = (name: string, tags: Iterable<string>, held: Held) =>
    Effect.gen(function* () {
      // Read before the epochs: an expiry written after this read changes the token
      // again, and the next read checks again.
      const token = yield* durable.expiries
      if (checkedAt.get(held) === token) return true
      if (yield* durable.currentEpochs(name, tags, held.epochs)) {
        checkedAt.set(held, token)
        return true
      }
      yield* Ref.update(state, (s) =>
        Bool.match(Option.getOrUndefined(entryOf(s, name).held) === held, {
          onTrue: () => withEntry(s, name, expiredEntry),
          onFalse: () => s,
        }),
      )
      return false
    })

  /** What the storage kept, put in memory: only if memory still holds nothing and
   * nothing touched the key while the storage answered. A value written meanwhile
   * (a `set`) is newer than anything on disk. Gives what is shown of it. */
  const install = (name: string, options: ReadOptions, schema: Codec, saved: Durable.Timed, asked: number) => {
    const tags = new Set(saved.tags ?? options.tags?.(saved.value) ?? [])
    return serially(
      name,
      !!saved.reads?.length,
    )(
      Effect.gen(function* () {
        // Recheck under the commit lock: a writer may have run after the disk read, this
        // session's or another over the same storage (another tab, another instance).
        if (!(yield* stillCurrent(name, saved, tags))) return Option.none<Held>()
        const installed = yield* Ref.modify(state, (s) => {
          const entry = entryOf(s, name)
          const matches = entry.owner === undefined || entry.owner === (options[cacheOwner] ?? schema.ast)
          const free =
            matches &&
            Option.isNone(entry.held) &&
            !touchedSince(s, [name, ...tags], asked) &&
            now() < saved.usableUntil
          const held = heldOf(saved.value, 0, saved.usableUntil, saved.version ?? "", saved.epochs ?? {})
          return Bool.match(free, {
            onFalse: () => [Option.none<Held>(), s] as const,
            onTrue: () =>
              [
                Option.some(held),
                withEntry(withReads(s, name, new Map(saved.reads)), name, (entry) =>
                  holding({ ...entry, tags, schema: Option.some(schema), storesValue: true }, held),
                ),
              ] as const,
          })
        })
        if (Option.isNone(installed) || (yield* stillCurrent(name, saved, tags))) return installed
        // Another writer over the same storage takes none of this session's locks: an
        // expiry it finished while the check above read is only seen now. What memory
        // took of the record leaves it again, unless something replaced it meanwhile.
        yield* Ref.update(state, (s) =>
          Bool.match(Option.getOrUndefined(entryOf(s, name).held) === installed.value, {
            onTrue: () => withEntry(withReads(s, name, noReads), name, expiredEntry),
            onFalse: () => s,
          }),
        )
        return Option.none<Held>()
      }),
    )
  }

  /** A read, from the storage: what a reload, or another tab, left there. Drawn at
   * once, and stale: the caller loads it again behind it. */
  const fromStorage = (name: string, options: ReadOptions, schema: Codec): Effect.Effect<Lookup> =>
    Effect.gen(function* () {
      const asked = (yield* Ref.get(state)).clock
      const stored = yield* fromStore(name, schema, options.tags)
      const touched = touchedSince(yield* Ref.get(state), [name], asked)
      const usable = Option.filter(stored, (saved) => now() < saved.usableUntil)
      return yield* Bool.match(touched, {
        // Touched while the storage answered: read again, from memory.
        onTrue: () => Effect.succeed(Lookup.Again({ options })),
        onFalse: () =>
          Option.match(usable, {
            onNone: () => Effect.succeed(Lookup.Network()),
            onSome: (saved) =>
              Effect.map(
                install(name, options, schema, saved, asked),
                Option.match({
                  onNone: () => Lookup.Again({ options }),
                  onSome: (held) => Lookup.Answered({ read: { ...answering(name, held), source: "stored" } }),
                }),
              ),
          }),
      })
    })

  /** A read that memory does not answer: the storage is asked only for a key that is
   * read with a schema, holds nothing and is not loading; anything else loads. */
  const beyondMemory = (
    name: string,
    options: ReadOptions,
    schema: Option.Option<Codec>,
    held: Option.Option<Held>,
    loading: boolean,
  ): Effect.Effect<Lookup> =>
    Option.match(
      Option.filter(schema, () => !options.force && Option.isNone(held) && !loading),
      {
        onNone: () => Effect.succeed(Lookup.Network()),
        onSome: (schema) => fromStorage(name, options, schema),
      },
    )

  /** What memory, or the storage, answers a read with, after its contract is claimed. */
  const lookup = Effect.fnUntraced(function* (
    name: string,
    options: ReadOptions,
    loading: boolean,
  ): Effect.fn.Return<Lookup, unknown> {
    used(name)
    yield* checkReader(name, options)
    yield* Effect.annotateCurrentSpan({ key: name, force: options.force })
    const schema = Option.fromNullishOr(options.schema)
    if (options.schema && !peekEntry(name).storesValue) {
      yield* Ref.update(state, (s) =>
        withEntry(s, name, (entry) => ({
          ...entry,
          storesValue: true,
          schema: Option.orElse(entry.schema, () => schema),
        })),
      )
    }
    const { held, tags } = yield* entryNow(name)
    // A key is shared by routes, and held as one of them read it: what memory holds is
    // this read's only if it is of this read's type. Another type is loaded again.
    const mine = yield* Option.match(held, {
      onNone: () => Effect.succeed(true),
      onSome: (held) => fits(schema, held.data),
    })
    const changed = Option.getOrUndefined(held) !== Option.getOrUndefined(peekEntry(name).held)
    const at = now()
    // Fresh, and usable, until those times, not at them: an answer that is stale at once
    // (no-cache) is asked for again on every read, the same millisecond included.
    const usable = Option.filter(held, (held) => !options.force && at < held.usableUntil)
    return yield* Match.value({ changed, another: !mine && !options.force }).pipe(
      // Changed while it was checked: read again.
      Match.when({ changed: true }, () => Effect.succeed(Lookup.Again({ options }))),
      Match.when({ another: true }, () => Effect.succeed(Lookup.Again({ options: { ...options, force: true } }))),
      Match.orElse(() =>
        Option.match(usable, {
          onSome: (held) =>
            Effect.map(stillHeld(name, tags, held), (current) => {
              // Made old by an expiry another writer finished: read again, from the storage or the network.
              if (!current) return Lookup.Again({ options })
              return Lookup.Answered({
                read: {
                  ...readHeld(held, at, builtFromOf(name)),
                  source: Bool.match(at >= held.freshUntil, {
                    onTrue: () => "stale-cache" as const,
                    onFalse: () => "cache" as const,
                  }),
                },
              })
            }),
          onNone: () => beyondMemory(name, options, schema, held, loading),
        }),
      ),
    )
  })

  // Reuse within a batch ignores staleTime, but never an intervening write
  // or expiry. Failures and private reads have no held epochs to consult.
  const checkpoint = Effect.fnUntraced(function* (name: string, names: ReadonlyArray<string>) {
    const epochs = yield* durable.epochsOf(expiryNames(name, names))
    const before = yield* durable.version(name)
    return (read?: VersionedRead) =>
      Effect.gen(function* () {
        if (!(yield* versionIs(name, Option.some(read?.version ?? before)))) return false
        if (!read?.keep) return yield* durable.currentEpochs(name, names, epochs)
        const { held, tags } = peekEntry(name)
        if (Option.isNone(held) || held.value.version !== read.version) return false
        if (!(yield* stillHeld(name, tags, held.value))) return false
        return yield* durable.storedReadsCurrent(entries.readsOf(yield* Ref.get(state), name))
      })
  })

  return { lookup, checkpoint }
})

export type Lookups = Effect.Success<typeof make>

export class SessionLookups
  extends /*#__PURE__*/ Context.Service<SessionLookups, Lookups>()("adeptus/cache/SessionLookups") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionLookups, make)
