import { Boolean as Bool, Cause, Clock, Context, Effect, Exit, Layer, MutableRef, Option } from "effect"
import type { RouteId } from "../Ids"
import type { Codec } from "../cache/CacheContract"
import * as Json from "./Json"
import type { EventBody, Outcome } from "./Event"
import { RouterJournal } from "./Journal"

/**
 * How the pieces of one router write to its journal: one counter for all of them, so
 * the events read in the order they happened, and the time from the router's `Clock`.
 * Built once per router, and only there; with no journal it writes nothing.
 */
export class JournalWriter extends Context.Service<JournalWriter, {
  readonly write: (body: EventBody) => Effect.Effect<void>
  /** The number of the last event written: 0 before any, and always with no journal. */
  readonly last: () => number
  /** A loader's call, heard as it starts and as it ends, with what it answered as
   * JSON (by `codec`, the route's schema, if it has one). */
  readonly loader: (route: RouteId, key: string, codec: Option.Option<Codec>) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
}>()("effect-router/journal/JournalWriter") {}

/** What an exit says of how its work ended. */
export const outcomeOf = <A, E>(exit: Exit.Exit<A, E>): Outcome =>
  Exit.match(exit, {
    onSuccess: () => "success",
    onFailure: (cause) => Bool.match(Cause.hasInterruptsOnly(cause), { onTrue: () => "interrupted", onFalse: () => "failure" }),
  })

const silent = JournalWriter.of({ write: () => Effect.void, last: () => 0, loader: () => (self) => self })

const writing = (journal: RouterJournal) => {
  const seq = MutableRef.make(0)
  const write = (body: EventBody) =>
    Effect.map(Clock.currentTimeMillis, (at) => journal.record({ ...body, seq: MutableRef.incrementAndGet(seq), at }))
  return JournalWriter.of({
    write,
    last: () => MutableRef.get(seq),
    loader: (route, key, codec) => (self) =>
      Effect.flatMap(Effect.andThen(write({ _tag: "LoaderStarted", route, key }), Clock.currentTimeMillis), (started) =>
        self.pipe(Effect.onExit((exit) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) => {
            const answered = Exit.match(exit, {
              onSuccess: (value) => Option.match(Json.encode(codec, value), { onNone: () => ({}), onSome: (data) => ({ data }) }),
              onFailure: (cause) =>
                Option.match(Option.flatMap(Cause.findErrorOption(cause), (error) => Json.encode(Option.none(), error)), {
                  onNone: () => ({}),
                  onSome: (error) => ({ error }),
                }),
            })
            return write({ _tag: "LoaderEnded", route, key, outcome: outcomeOf(exit), millis: now - started, ...answered })
          })))),
  })
}

export const layer = Layer.effect(JournalWriter, Effect.gen(function*() {
  const journal = yield* RouterJournal
  return Bool.match(journal.enabled, { onTrue: () => writing(journal), onFalse: () => silent })
}))
