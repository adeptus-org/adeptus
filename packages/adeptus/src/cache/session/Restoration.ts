import { Boolean as Bool, Context, Effect, Layer, Option, Ref } from "effect"
import { cacheOwner } from "../../core/cache/CacheKey"
import { Lookup } from "../../core/cache/Cache"
import type { Codec, ReadOptions } from "../../core/cache/CacheContract"
import { SessionEntries } from "./Entries"
import { SessionPublication } from "./Publication"
import { SessionStorage } from "./Durable"
import type * as Durable from "./Durable"
import { entryOf, expiredEntry, heldOf, holding, noReads, touchedSince, withEntry, withReads } from "./State"
import type { Held } from "./State"

// Only a persistent session can restore a cold value or find a remote winner.
const make = /*#__PURE__*/ Effect.gen(function* () {
  const { state, now, serially, answering } = yield* SessionEntries
  const { isCurrent, fromStore } = yield* SessionStorage
  const { install } = yield* SessionPublication

  /** A cold read fills an empty slot as stale. A fresh concurrent winner can
   * replace a different revision. Both yield to local writes since the request. */
  const installLocked = (
    name: string,
    options: ReadOptions,
    schema: Codec,
    saved: Durable.Timed,
    asked: number,
    winner = false,
  ) => {
    const tags = new Set(saved.tags ?? options.tags?.(saved.value) ?? [])
    return install(
      Effect.gen(function* () {
        // Recheck before publication: a writer may have run after the disk read, this
        // session's or another over the same storage (another tab, another instance).
        if (!(yield* isCurrent(name, saved, tags, saved.reads ?? []))) return Option.none<Held>()
        const installed = yield* Ref.modify(state, (s) => {
          const entry = entryOf(s, name)
          const matches = entry.owner === undefined || entry.owner === (options[cacheOwner] ?? schema.ast)
          const free =
            matches &&
            (Option.isNone(entry.held) || (winner && entry.held.value.version !== saved.version)) &&
            !touchedSince(s, [name, ...tags], asked) &&
            (!winner || now() < saved.freshUntil) &&
            now() < saved.usableUntil
          if (!free) return [Option.none<Held>(), s] as const
          const held = heldOf(
            saved.value,
            winner ? saved.freshUntil : 0,
            saved.usableUntil,
            saved.version ?? "",
            saved.epochs ?? {},
          )
          return [
            Option.some(held),
            withEntry(withReads(s, name, new Map(saved.reads)), name, (entry) =>
              holding({ ...entry, tags, schema: Option.some(schema), storesValue: true }, held),
            ),
          ] as const
        })
        if (Option.isNone(installed) || (yield* isCurrent(name, saved, tags, saved.reads ?? []))) return installed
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

  /** A fresh concurrent value can win just like a local write. Rebuild a
   * projection on the next attempt so it owns its own input observations. */
  const winner = Effect.fnUntraced(function* (name: string, options: ReadOptions, from: number, previous: string) {
    if (!options.schema) return Option.none<Held>()
    const saved = yield* fromStore(name, options.schema, options.tags)
    if (Option.isNone(saved) || !saved.value.version || saved.value.version === previous || saved.value.reads?.length)
      return Option.none<Held>()
    return yield* installLocked(name, options, options.schema, saved.value, from, true)
  })

  /** A read, from the storage: what a reload, or another tab, left there. Drawn at
   * once, and stale: the caller loads it again behind it. */
  const fromStorage = (name: string, options: ReadOptions, schema: Codec): Effect.Effect<Lookup> =>
    Effect.gen(function* () {
      const asked = (yield* Ref.get(state)).clock
      const stored = yield* fromStore(name, schema, options.tags)
      const touched = touchedSince(yield* Ref.get(state), [name], asked)
      // A local write during the storage read takes precedence.
      if (touched) return Lookup.Again({ options })
      if (Option.isNone(stored) || now() >= stored.value.usableUntil) return Lookup.Network()
      const installed = yield* serially(name)(installLocked(name, options, schema, stored.value, asked))
      if (Option.isNone(installed)) return Lookup.Again({ options })
      return Lookup.Answered({ read: { ...answering(name, installed.value), source: "stored" } })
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

  return { beyondMemory, winner }
})

export class SessionRestoration
  extends /*#__PURE__*/ Context.Service<SessionRestoration, Effect.Success<typeof make>>()(
    "adeptus/cache/SessionRestoration",
  ) {}

export const layer = /*#__PURE__*/ Layer.effect(SessionRestoration, make)
export const local = /*#__PURE__*/ Layer.succeed(SessionRestoration, {
  beyondMemory: () => Effect.succeed(Lookup.Network()),
  winner: () => Effect.succeedNone,
})
