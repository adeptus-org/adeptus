import { Context, Effect, HashMap, Layer, Option, Record, Ref } from "effect"
import { expiryNames } from "../../core/cache/Coherence"
import { SessionStorage } from "./Durable"
import type * as Durable from "./Durable"
import { SessionEntries } from "./Entries"

// Other sessions do not take our locks. A revision tracks writes to the key.
// Epochs also cover invalidations that only name a tag or a query family.

/** Storage observations taken before the loader starts, indexed by its local tick. */
interface Start {
  readonly version: string
  readonly token: string | undefined
  readonly epochs: Readonly<Record<string, string>>
  /** Whether its key is still being loaded: once not, nobody lands it any more. */
  readonly producing: () => boolean
}

type Storage = Pick<Durable.Storage, "isCurrent" | "observe" | "ownEpoch">

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const { markLoad, peekEntry } = yield* SessionEntries
  const durable: Storage = yield* SessionStorage
  const starts = yield* Ref.make(HashMap.empty<number, Start>())

  /** Mark the start before storage I/O so a local write during that I/O still wins. */
  const begin = (name: string, producing: () => boolean) =>
    Effect.gen(function* () {
      const tick = yield* markLoad(name)
      const seen = yield* durable.observe(name, expiryNames(name, peekEntry(name).tags), true)
      yield* Ref.update(starts, (all) =>
        HashMap.set(
          HashMap.filter(all, (start) => start.producing()),
          tick,
          { version: seen?.version ?? "", token: seen?.token, epochs: seen?.epochs ?? {}, producing },
        ),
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
  const landing = (name: string, tags: Iterable<string>, tick: number, reads: ReadonlyMap<string, string>) =>
    Effect.gen(function* () {
      const names = expiryNames(name, tags)
      const seen = yield* durable.observe(name, names, false)
      const epochs: Readonly<Record<string, string>> = seen?.epochs ?? {}
      const start = HashMap.get(yield* Ref.get(starts), tick)
      yield* Ref.update(starts, HashMap.remove(tick))
      const version = Option.getOrUndefined(start)?.version
      const evidence = {
        version,
        epochs,
        ifCurrent: durable.isCurrent(name, { version, epochs }, tags, reads),
      }
      if (!seen || (Option.isSome(start) && start.value.token === undefined)) return { ...evidence, madeOld: true }
      if (Option.isNone(start)) return { ...evidence, madeOld: false }
      // Adoption and revocation can change the key without expiring any tag.
      if (start.value.version !== seen.version) return { ...evidence, madeOld: true }
      if (start.value.token === seen.token) return { ...evidence, madeOld: false }
      const before = start.value.epochs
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
    Ref.update(starts, (all) =>
      HashMap.modify(all, peekEntry(name).loadedFrom, (start) =>
        start.version === previous ? { ...start, version: token } : start,
      ),
    )

  return { begin, landing, retireProjection }
})

export type Starts = Effect.Success<typeof make>

/** The revision and expiry stamps observed by each load in flight. */
export class SessionStarts
  extends /*#__PURE__*/ Context.Service<SessionStarts, Starts>()("adeptus/cache/SessionStarts") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionStarts, make)
