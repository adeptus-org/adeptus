import { Effect, Layer, Option, Ref, Scope, Stream } from "effect"
import { SessionStorage } from "./Durable"
import { SessionEntries } from "./Entries"
import { expiredEntry, withEntry } from "./State"

// What another writer changed (another tab over the same storage): memory lets go of
// a value whose version moved elsewhere, so the next read finds the storage's, not a
// copy nothing current agrees with. Nothing is loaded or told: the next read decides,
// and a write this tab makes is never heard back.

/** Forgets what memory holds of `name` if the storage's version of it is another. */
const forgetting = /*#__PURE__*/ Effect.gen(function* () {
  const { state, peekEntry, entryNow, serially } = yield* SessionEntries
  const { version } = yield* SessionStorage
  return (name: string): Effect.Effect<void> => {
    // Nothing held, nothing to forget: no lock, and no read of the storage.
    if (Option.isNone(peekEntry(name).held)) return Effect.void
    return serially(name)(
      Effect.gen(function* () {
        const { held } = yield* entryNow(name)
        if (Option.isNone(held) || held.value.version === (yield* version(name))) return
        yield* Ref.update(state, (s) => withEntry(s, name, expiredEntry))
      }),
    )
  }
})

const start = /*#__PURE__*/ Effect.gen(function* () {
  const { changedElsewhere } = yield* SessionStorage
  const forget = yield* forgetting
  // Listening starts here, before the session is used: a change another writer makes
  // before the fiber below first runs waits in the stream rather than being missed.
  const changes = yield* changedElsewhere
  yield* Effect.forkIn(Stream.runForEach(changes, forget), yield* Scope.Scope)
})

/** The session's ear on its storage, listening until its Scope closes. */
export const layer = /*#__PURE__*/ Layer.effectDiscard(start)
