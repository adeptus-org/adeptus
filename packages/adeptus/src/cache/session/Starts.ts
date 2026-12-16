import { Context, Effect, HashMap, Layer, Option, Record, Ref } from "effect"
import { expiryNames } from "../../core/cache/Coherence"
import { SessionStorage } from "./Durable"
import type * as Durable from "./Durable"
import { SessionEntries } from "./Entries"

// What the storage said of a key's expiries when a load of it began: another writer
// over the storage (another tab, another instance) takes none of this session's
// locks, so an expiry it made while the load was in flight shows only there.

/** A load as it began: the storage's expiry token, and the epochs of the names that made
 * the key old as memory knew them, read in that order. */
interface Start {
  readonly token: string
  readonly epochs: Readonly<Record<string, string>>
  /** Whether its key is still being loaded: once not, nobody lands it any more. */
  readonly producing: () => boolean
}

type Storage = Pick<Durable.Storage, "expiries" | "epochsOf" | "ownEpoch">

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const { markLoad, peekEntry } = yield* SessionEntries
  const durable: Storage = yield* SessionStorage
  const starts = yield* Ref.make(HashMap.empty<number, Start>())

  /** Marks the load about to begin, after what the storage says of its expiries: the
   * tick it lands with. Lets go of what loads nobody lands any more began with. */
  const begin = (name: string, producing: () => boolean) =>
    Effect.gen(function* () {
      const token = yield* durable.expiries
      const epochs = yield* durable.epochsOf(expiryNames(name, peekEntry(name).tags))
      const tick = yield* markLoad(name)
      yield* Ref.update(starts, (all) =>
        HashMap.set(
          HashMap.filter(all, (start) => start.producing()),
          tick,
          { token, epochs, producing },
        ),
      )
      return tick
    })

  /**
   * The epochs of the names that make a key with these tags old, as the storage says
   * now, and whether an expiry another writer started since the load landing at `tick`
   * began made one of them old: then its answer may not have that change.
   *
   * The token moves before an expiry writes its epochs and after: read after the epochs,
   * unchanged since the load began, no expiry started since, and every epoch read is of
   * one that started before the load did, whose change the load saw. Moved, a name the
   * load began knowing is old if its epoch moved, and one it did not know if it was ever
   * expired at all, unless this session's own expiry alone moved it: that one is told by
   * `touched` (an explicit expiry) or by the versions the load read (one that followed
   * a write), as before. A load this session did not see begin is not made old here.
   */
  const landing = (name: string, tags: Iterable<string>, tick: number) =>
    Effect.gen(function* () {
      const names = expiryNames(name, tags)
      const epochs: Readonly<Record<string, string>> = yield* durable.epochsOf(names)
      const token = yield* durable.expiries
      const start = HashMap.get(yield* Ref.get(starts), tick)
      yield* Ref.update(starts, HashMap.remove(tick))
      if (Option.isNone(start) || start.value.token === token) return { epochs, madeOld: false }
      const before = start.value.epochs
      const madeOld = yield* Effect.findFirst(names, (key) => {
        const was = Option.getOrElse(Record.get(before, key), () => "")
        const is = epochs[key] ?? ""
        // This session's own expiry is told by `touched`, or by what the load read.
        return was === is ? Effect.succeed(false) : Effect.map(durable.ownEpoch(key, was, is), (own) => !own)
      })
      return { epochs, madeOld: Option.isSome(madeOld) }
    })

  return { begin, landing }
})

export type Starts = Effect.Success<typeof make>

/** What the storage said of each load in flight's expiries when it began. */
export class SessionStarts
  extends /*#__PURE__*/ Context.Service<SessionStarts, Starts>()("adeptus/cache/SessionStarts") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionStarts, make)
