import { Context, Effect, Layer, PubSub, Stream } from "effect"
import type { Scope } from "effect"
import type { RouterEvent } from "./Event"

/**
 * Where a router writes what it does: a development and test hook, off by default.
 *
 * `RouterJournal` is a reference whose default writes nothing and says so (`enabled`
 * false): a router checks it once, as it is made, and an app that provides none pays
 * nothing. `record` is called synchronously and must not throw. Production
 * observability goes through Effect's tracer, whose spans the router also opens.
 */
export interface RouterJournal {
  readonly enabled: boolean
  readonly record: (event: RouterEvent) => void
}

/** The journal that writes nothing. */
export const noop: RouterJournal = { enabled: false, record: () => {} }

export const RouterJournal = Context.Reference<RouterJournal>("effect-router/RouterJournal", {
  defaultValue: () => noop,
})

/** A journal whose last events can be read back. */
export interface Memory extends RouterJournal {
  /** The events it still holds, oldest first. */
  readonly events: () => ReadonlyArray<RouterEvent>
}

/** A ring buffer of the last `size` events (1,000 by default). */
export const makeMemory = (options?: { readonly size?: number | undefined }): Memory => {
  const size = Math.max(1, options?.size ?? 1_000)
  const buffer: Array<RouterEvent> = []
  let start = 0
  return {
    enabled: true,
    record: (event) => {
      if (buffer.length < size) buffer.push(event)
      else {
        buffer[start] = event
        start = (start + 1) % size
      }
    },
    events: () => buffer.length < size ? buffer.slice() : [...buffer.slice(start), ...buffer.slice(0, start)],
  }
}

/** One ring buffer for every router made under it. */
export const memory = (options?: { readonly size?: number | undefined }): Layer.Layer<never> =>
  Layer.succeed(RouterJournal, makeMemory(options))

/** Writes every event to several journals; enabled when any of them is. Two layers of
 * one reference do not compose: this is how a buffer and a panel hear the same router. */
export const fanout = (...journals: ReadonlyArray<RouterJournal>): RouterJournal => {
  const enabled = journals.filter((journal) => journal.enabled)
  return { enabled: enabled.length > 0, record: (event) => enabled.forEach((journal) => journal.record(event)) }
}

/** A journal heard as a stream: each subscriber hears the events written after it
 * subscribed, for as long as the scope lasts. */
export interface Streaming extends RouterJournal {
  readonly events: Stream.Stream<RouterEvent>
}

export const makeStreaming: Effect.Effect<Streaming, never, Scope.Scope> = Effect.map(
  Effect.acquireRelease(PubSub.unbounded<RouterEvent>(), PubSub.shutdown),
  (pubsub) => ({
    enabled: true,
    record: (event) => {
      PubSub.publishUnsafe(pubsub, event)
    },
    events: Stream.fromPubSub(pubsub),
  }),
)
