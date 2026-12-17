import { Boolean as Bool, Clock, Duration, Effect, Option, Schema } from "effect"
import { JournalWriter } from "../../journal/Writer"
import type { InitialDatum } from "../../ServerPayload"
import type { StoreShape } from "../../store/Store"
import { remainingAt } from "../../store/Store"
import { claimSnapshot, decoded } from "../history/Entry"
import { answerTags, type DataContract } from "../reads/Queries"
import type { Received } from "./Arrival"

/** A shipped value taken into the store, or held for the first decision when the
 * store would not keep it. */
export interface Taken {
  readonly value: unknown
  readonly kept: boolean
  readonly at: number
}

/** How what a render shipped is taken: each answer decoded, checked against the
 * version the store had, and dropped (None) when it lost a race. */
export interface Adoption {
  /** A shipped value, put in the store at the version it was shipped against. */
  readonly retain: (
    key: string,
    asked: DataContract,
    received: Received,
    raw: unknown,
    version: string,
    current: () => boolean,
  ) => Effect.Effect<Option.Option<Taken>>
  /** A `no-store` value: it replaces earlier copies without entering the store. */
  readonly once: (
    key: string,
    asked: DataContract,
    datum: Pick<InitialDatum, "observes" | "value">,
    version: string,
    active: Effect.Effect<boolean>,
  ) => Effect.Effect<Option.Option<unknown>>
  /** A shipped failure, decoded with its query's error schema. */
  readonly failure: (
    key: string,
    asked: DataContract,
    raw: unknown,
    version: string,
    current: () => boolean,
  ) => Effect.Effect<Option.Option<unknown>>
}

/** The same rules apply to inline and streamed data. A codec can suspend.
 * Check ownership after every operation that can yield, and commit against
 * the version observed before decoding. A lost race is a cache miss. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* (store: StoreShape): Effect.fn.Return<Adoption> {
  const clock = yield* Clock.Clock
  const journal = yield* Effect.serviceOption(JournalWriter)
  const now = () => clock.currentTimeMillisUnsafe()
  const retain = Effect.fnUntraced(function* (
    key: string,
    asked: DataContract,
    received: Received,
    raw: unknown,
    version: string,
    current: () => boolean,
  ) {
    const { entry, receivedAt } = received
    const codec = asked.source.definition.success
    const start = now()
    const at = Math.min(
      start,
      Option.getOrElse(receivedAt, () => start),
    )
    const usable = () => current() && remainingAt(entry.lifetime, at, now()).usableFor !== 0
    const unchanged = Effect.filterOrFail(store.version(key), (latest) => latest === version && usable())
    const [duration, answer] = yield* Effect.timed(decoded(Schema.toCodecJson(codec), raw))
    if (Option.isSome(journal)) {
      yield* journal.value.write({
        _tag: "RenderPhaseRecorded",
        phase: "decode",
        label: key,
        millis: Duration.toMillis(duration),
      })
    }
    const value = yield* Effect.fromOption(answer)
    yield* unchanged
    yield* Effect.filterOrFail(claimSnapshot(store, key, codec), (claimed) => claimed && usable())
    const kept = yield* store.adopt(key, value, {
      lifetime: entry.lifetime,
      receivedAt: at,
      // Only queries can write durable storage. A loader claims memory alone.
      ...Bool.match("loaderTags" in asked, { onTrue: () => ({}), onFalse: () => ({ schema: codec }) }),
      tags: answerTags(asked, value),
      ifVersion: version,
      builtFrom: entry.builtFrom,
    })
    // Only explicit one-shot delivery can use an unstored answer. A rejected
    // batch can leave this key unchanged when a dependency moved.
    yield* Bool.match(kept, {
      onTrue: () => Effect.filterOrFail(Effect.sync(usable), Boolean),
      onFalse: () =>
        Effect.asVoid(Effect.filterOrFail(unchanged, () => store.ports.cache.current().deliveryOnly === true)),
    })
    return { value, kept, at }
  }, Effect.option)

  /** A private value replaces earlier copies without itself entering the store. */
  const once = Effect.fnUntraced(function* (
    key: string,
    asked: DataContract,
    datum: Pick<InitialDatum, "value" | "observes">,
    version: string,
    active: Effect.Effect<boolean>,
  ) {
    const codec = asked.source.definition.success
    const owns = Effect.filterOrFail(active, Boolean)
    const value = yield* Effect.fromOption(yield* decoded(Schema.toCodecJson(codec), datum.value))
    yield* owns
    yield* Effect.filterOrFail(store.version(key), (latest) => latest === version)
    yield* Effect.filterOrFail(claimSnapshot(store, key, codec), Boolean)
    yield* owns
    yield* Effect.filterOrFail(
      store.revoke(key, version, { ...datum.observes, tags: answerTags(asked, value) }),
      Boolean,
    )
    yield* owns
    return value
  }, Effect.option)

  const failure = Effect.fnUntraced(function* (
    key: string,
    asked: DataContract,
    raw: unknown,
    version: string,
    current: () => boolean,
  ) {
    const error = yield* decoded(Schema.toCodecJson(asked.source.definition.error), raw)
    const latest = yield* store.version(key)
    return Option.filter(error, () => current() && latest === version)
  })
  return { retain, once, failure }
})
