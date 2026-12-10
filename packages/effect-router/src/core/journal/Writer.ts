import { Boolean as Bool, Cause, Clock, Context, Effect, Exit, Layer, MutableRef } from "effect"
import type { RouteId } from "../Ids"
import type { EventBody, Outcome } from "./Event"
import { RouterJournal } from "./Journal"

/**
 * How the pieces of one router write to its journal: one counter for all of them, so
 * the events read in the order they happened, and the time from the router's `Clock`.
 * Built once per router, and only there; with no journal it writes nothing.
 */
export class JournalWriter extends Context.Service<JournalWriter, {
  readonly write: (body: EventBody) => Effect.Effect<void>
  /** A loader's call, heard as it starts and as it ends. */
  readonly loader: (route: RouteId, key: string) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
}>()("effect-router/journal/JournalWriter") {}

/** What an exit says of how its work ended. */
export const outcomeOf = <A, E>(exit: Exit.Exit<A, E>): Outcome =>
  Exit.match(exit, {
    onSuccess: () => "success",
    onFailure: (cause) => Bool.match(Cause.hasInterruptsOnly(cause), { onTrue: () => "interrupted", onFalse: () => "failure" }),
  })

const silent = JournalWriter.of({ write: () => Effect.void, loader: () => (self) => self })

const writing = (journal: RouterJournal) => {
  const seq = MutableRef.make(0)
  const write = (body: EventBody) =>
    Effect.map(Clock.currentTimeMillis, (at) => journal.record({ ...body, seq: MutableRef.incrementAndGet(seq), at }))
  return JournalWriter.of({
    write,
    loader: (route, key) => (self) =>
      Effect.flatMap(Effect.andThen(write({ _tag: "LoaderStarted", route, key }), Clock.currentTimeMillis), (started) =>
        self.pipe(Effect.onExit((exit) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            write({ _tag: "LoaderEnded", route, key, outcome: outcomeOf(exit), millis: now - started }))))),
  })
}

export const layer = Layer.effect(JournalWriter, Effect.gen(function*() {
  const journal = yield* RouterJournal
  return Bool.match(journal.enabled, { onTrue: () => writing(journal), onFalse: () => silent })
}))
