import { Array as Arr, Context, Effect, Layer, Option, PubSub, Stream } from "effect"
import type { RouterEvent } from "./Event"
import { decodeShipped } from "./Shipped"

/**
 * Where a router writes what it does: a development and test hook, off by default.
 *
 * `RouterJournal` is a reference whose default writes nothing and says so (`enabled`
 * false): a router checks it once, as it is made, and an app that provides none
 * keeps no event. `record` is called synchronously and must not throw. The router
 * also tells each event to the span it happens in, journal or not: that is what
 * production sees, through Effect's tracer.
 */
export interface RouterJournal {
  readonly enabled: boolean
  /** Explicit local DevTools opt-in for enhanced server form timings. */
  readonly actionTimings?: boolean
  readonly record: (event: RouterEvent) => void
  /** Reads the events a server's render carried in its page (`ServerPayload.journal`),
   * each encoded: the journals made here read them (`Journal.decodeShipped`). One
   * without it is told none of them, and an app with no such journal never loads
   * their schema. */
  readonly shipped?: (encoded: ReadonlyArray<unknown>) => ReadonlyArray<RouterEvent>
}

/** Tells a journal the events a server's render carried, as the server's. */
export const recordShipped = (journal: RouterJournal, encoded: ReadonlyArray<unknown>): void => {
  for (const event of journal.shipped?.(encoded) ?? []) journal.record({ ...event, origin: "server" })
}

/** The journal that writes nothing. */
export const noop: RouterJournal = { enabled: false, record: () => {} }

export const RouterJournal = /*#__PURE__*/ Context.Reference<RouterJournal>("adeptus/RouterJournal", {
  defaultValue: () => noop,
})

/** A journal that keeps its last events and is heard as a stream. */
export interface Kept extends RouterJournal {
  /** What it keeps now, oldest first. */
  readonly events: Effect.Effect<ReadonlyArray<RouterEvent>>
  /** What it keeps, then each event written after: a late reader misses none it keeps. */
  readonly stream: Stream.Stream<RouterEvent>
}

/** A journal over a `PubSub` that replays its last `size` events (1,000 by default)
 * to whoever subscribes: one sink for reading back and for following. */
export const make = (options?: { readonly size?: number | undefined }): Effect.Effect<Kept> => {
  const size = Math.max(1, options?.size ?? 1_000)
  return Effect.map(PubSub.unbounded<RouterEvent>({ replay: size }), (pubsub) => ({
    enabled: true,
    shipped: decodeShipped,
    record: (event) => {
      PubSub.publishUnsafe(pubsub, event)
    },
    events: Effect.scoped(Effect.flatMap(PubSub.subscribe(pubsub), (subscription) => PubSub.takeUpTo(subscription, size))),
    stream: Stream.fromPubSub(pubsub),
  }))
}

/** One kept journal for every router made under it. */
export const layer = (options?: { readonly size?: number | undefined }): Layer.Layer<never> =>
  Layer.effect(RouterJournal, make(options))

/** Writes every event to several journals; enabled when any of them is, and reading
 * shipped events when one of them does. Two layers of one reference do not compose:
 * this is how a panel and a test's journal hear the same router. */
export const fanout = (...journals: ReadonlyArray<RouterJournal>): RouterJournal => {
  const enabled = journals.filter((journal) => journal.enabled)
  const record = (event: RouterEvent) => enabled.forEach((journal) => journal.record(event))
  return Option.match(Arr.findFirst(enabled, (journal) => Option.fromUndefinedOr(journal.shipped)), {
    onNone: (): RouterJournal => ({ enabled: enabled.length > 0, record }),
    onSome: (shipped): RouterJournal => ({ enabled: true, record, shipped }),
  })
}
