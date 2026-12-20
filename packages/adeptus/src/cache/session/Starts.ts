import { Context, Effect, Layer, Option, Record, Ref } from "effect"
import { expiryNames } from "../../core/cache/Coherence"
import { SessionStorage } from "./Durable"
import type * as Durable from "./Durable"
import { withEntry } from "./State"
import { SessionEntries } from "./Entries"

// Other sessions do not take our locks. A revision tracks writes to the key.
// Epochs also cover invalidations that only name a tag or a query family.

/** Storage observations taken before the loader starts, indexed by its local tick. */
export interface Start {
  readonly version: string
  readonly token: string | undefined
  readonly epochs: Readonly<Record<string, string>>
}

type Storage = Pick<Durable.Storage, "observe" | "ownEpoch">

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const { state, markLoad, peekEntry } = yield* SessionEntries
  const durable: Storage = yield* SessionStorage
  // Keep the current producer's proof with the entry. A superseded
  // producer cannot consume or release its replacement's observations.
  const begin = Effect.fnUntraced(function* (name: string) {
    const tick = yield* Effect.acquireRelease(markLoad(name), (tick) =>
      Ref.update(state, (s) =>
        withEntry(s, name, (entry) => (entry.loadedFrom === tick ? { ...entry, start: undefined } : entry)),
      ),
    )
    const seen = yield* durable.observe(name, expiryNames(name, peekEntry(name).tags), true)
    yield* Ref.update(state, (s) =>
      withEntry(s, name, (entry) => (entry.loadedFrom === tick ? { ...entry, start: seen } : entry)),
    )
    return tick
  })

  /**
   * The epochs of the names that make a key with these tags old, as the storage says
   * now, and whether an expiry another writer started since the load landing at `tick`
   * began made one of them old: then its answer may not have that change.
   *
   * Atomic storage advances the marker with the epochs. Text stores bracket
   * the writes with two advances. Read it before the initial stamps and after
   * the final stamps to catch expiry of tags discovered by the loader.
   * If it moved, compare only relevant names, including newly discovered tags.
   */
  const landing = (name: string, tags: Iterable<string>, tick: number) =>
    Effect.gen(function* () {
      const names = expiryNames(name, tags)
      const seen = yield* durable.observe(name, names, false)
      const epochs: Readonly<Record<string, string>> = seen?.epochs ?? {}
      const entry = peekEntry(name)
      const start = entry.loadedFrom === tick ? entry.start : undefined
      const version = start?.version
      const evidence = {
        version,
        condition: { _tag: "Prepared" as const, version, epochs, names, localNames: names, tick },
      }
      if (!seen || !start) return { ...evidence, madeOld: true }

      // Adoption and revocation can change the key without expiring any tag.
      if (start.version !== seen.version) return { ...evidence, madeOld: true }
      if (start.token === seen.token) return { ...evidence, madeOld: false }
      const before = start.epochs
      const madeOld = yield* Effect.findFirst(names, (key) => {
        const was = Option.getOrElse(Record.get(before, key), () => "")
        const is = epochs[key] ?? ""
        // This session's own expiry is told by `touched`, or by what the load read.
        return was === is ? Effect.succeed(false) : Effect.map(durable.ownEpoch(key, was, is), (own) => !own)
      })
      return { ...evidence, madeOld: Option.isSome(madeOld) }
    })

  /** A local change to an input retires the previous projection. Its running
   * replacement validates its own inputs at landing. Follow only an exact local
   * transition so a remote revision in between still fences the result. */
  const retireProjection = (name: string, previous: string, token: string) =>
    Ref.update(state, (s) =>
      withEntry(s, name, (entry) =>
        entry.start?.version === previous ? { ...entry, start: { ...entry.start, version: token } } : entry,
      ),
    )

  return { begin, landing, retireProjection }
})

export type Starts = Effect.Success<typeof make>

/** The revision and expiry stamps observed by each load in flight. */
export class SessionStarts
  extends /*#__PURE__*/ Context.Service<SessionStarts, Starts>()("adeptus/cache/SessionStarts") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionStarts, make)
