import { Boolean as Bool, Cause, Clock, Context, Effect, Exit, Option, Ref } from "effect"
import type { Tracer } from "effect"
import type { RouteId } from "../Ids"
import type { Codec } from "../cache/CacheContract"
import * as Json from "./Json"
import { summarizeCause } from "./CauseSummary"
import type { EventBody, LoaderStarted, Outcome, ReadDetails, RenderPhase, RouterEvent, SimulatedWait } from "./Event"
import { RouterJournal } from "./Journal"
import { operations, type Operations } from "./Operations"
import * as Wiring from "../effect/Wiring"

type LoaderIdentity = Pick<typeof LoaderStarted.Type, "route" | "key">

interface LoaderObservations {
  readonly wait: (wait: SimulatedWait) => void
  readonly report: (details: ReadDetails) => Effect.Effect<void>
}

/**
 * How the pieces of one router tell what they do: one counter for all of them, so the
 * events read in the order they happened, and the time from the router's `Clock`.
 * Each event goes to the span it happens in, as a span event (what a tracer exports),
 * and to the journal, if there is one, with that span's ids. Built once per router.
 */
export class JournalWriter
  extends /*#__PURE__*/ Context.Service<
    JournalWriter,
    {
      readonly operations: Operations
      readonly write: (body: EventBody) => Effect.Effect<void>
      /** The number of the last event written: 0 before any. */
      readonly last: () => number
      /** A loader's call, heard as it starts and as it ends; with a journal, with what it
       * answered as JSON (by `codec`, the route's schema, if it has one). */
      readonly loader: (
        identity: LoaderIdentity,
        codec: Option.Option<Codec>,
      ) => <A, E, R>(run: (observations: LoaderObservations) => Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
    }
  >()("adeptus/journal/JournalWriter") {}

/** Ambient hook provided by `ScreenDrawing.prepare` so lazy view slots can record `ModuleLoaded` without requiring `JournalWriter` in their type. */
export const ModuleLoadedHook = /*#__PURE__*/ Context.Reference<
  (route: RouteId, millis: number) => Effect.Effect<void>
>("adeptus/journal/ModuleLoadedHook", { defaultValue: () => () => Effect.void })

/** Ambient hook provided by `ScreenDrawing.show` so render/transition layers can record `RenderPhaseRecorded` without coupling to `JournalWriter`. */
export const RenderPhaseHook = /*#__PURE__*/ Context.Reference<
  (phase: RenderPhase, label: string, millis: number) => Effect.Effect<void>
>("adeptus/journal/RenderPhaseHook", { defaultValue: () => () => Effect.void })

/** What an exit says of how its work ended. */
export const outcomeOf = <A, E>(exit: Exit.Exit<A, E>): Outcome =>
  Exit.match(exit, {
    onSuccess: () => "success",
    onFailure: (cause) =>
      Bool.match(Cause.hasInterruptsOnly(cause), { onTrue: () => "interrupted", onFalse: () => "failure" }),
  })

/** What a span is told of an event: its plain fields, none of the app's data or form. */
const told = new Set([
  "_tag",
  "seq",
  "at",
  "data",
  "error",
  "fields",
  "server",
  "traceId",
  "spanId",
  "operationId",
  "parentIds",
  "simulatedWaits",
])
const attributesOf = (event: RouterEvent): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(event)
      .filter(([name]) => !told.has(name))
      .map(([name, value]) => [`router.${name}`, value]),
  )

const make = (journal: RouterJournal) =>
  Effect.gen(function* () {
    const seq = yield* Ref.make(0)
    const links = yield* operations(journal.enabled)
    const write = (body: EventBody) =>
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis
        const nanos = yield* Clock.currentTimeNanos
        const number = yield* Ref.updateAndGet(seq, (n) => n + 1)
        const span = yield* Effect.option(Effect.currentSpan)
        const ids = Option.match(span, {
          onNone: () => ({}),
          onSome: (span: Tracer.Span) => ({ traceId: span.traceId, spanId: span.spanId }),
        })
        const event: RouterEvent = { ...body, seq: number, at, ...ids, ...(yield* links.current) }
        if (Option.isSome(span)) span.value.event(`router.${event._tag}`, nanos, attributesOf(event))
        journal.record(event)
      })
    /** What a loader answered, as JSON: only kept, so only worked out, with a journal. */
    const answered =
      (codec: Option.Option<Codec>) =>
      <A, E>(exit: Exit.Exit<A, E>) =>
        Bool.match(journal.enabled, {
          onFalse: () => ({}),
          onTrue: () =>
            Exit.match(exit, {
              onSuccess: (value) =>
                Option.match(Json.encode(codec, value), { onNone: () => ({}), onSome: (data) => ({ data }) }),
              onFailure: (cause) => {
                const summarized = summarizeCause(cause)
                const errField = Option.match(
                  Option.flatMap(Cause.findErrorOption(cause), (error) => Json.encode(Option.none(), error)),
                  { onNone: () => ({}), onSome: (error) => ({ error }) },
                )
                return Bool.match(summarized.length > 0, {
                  onTrue: () => ({ ...errField, cause: summarized }),
                  onFalse: () => errField,
                })
              },
            }),
        })
    return JournalWriter.of({
      operations: links,
      write,
      last: () => Ref.getUnsafe(seq),
      loader:
        ({ route, key }, codec) =>
        (run) =>
          Effect.flatMap(
            Effect.andThen(write({ _tag: "LoaderStarted", route, key }), Clock.currentTimeMillis),
            (started) => {
              let simulatedWaits: Array<SimulatedWait> | undefined
              let details: ReadDetails = {}
              const work = run({
                wait: (wait) => {
                  ;(simulatedWaits ??= []).push(wait)
                },
                report: (sample) =>
                  Effect.sync(() => {
                    details = sample
                  }),
              })
              return work.pipe(
                Effect.onExit((exit) =>
                  Effect.flatMap(Clock.currentTimeMillis, (now) =>
                    write({
                      _tag: "LoaderEnded",
                      route,
                      key,
                      outcome: outcomeOf(exit),
                      millis: now - started,
                      ...(simulatedWaits && {
                        simulatedWaits,
                        simulatedMillis: simulatedWaits.reduce((total, wait) => total + wait.millis, 0),
                      }),
                      ...details,
                      ...answered(codec)(exit),
                    }),
                  ),
                ),
              )
            },
          ),
    })
  })

export const piece = /*#__PURE__*/ Wiring.piece(
  JournalWriter,
  /*#__PURE__*/ Effect.gen(function* () {
    return yield* make(yield* RouterJournal)
  }),
)

/** The piece made alone, as a Layer. */
export const layer = /*#__PURE__*/ Wiring.layer(piece)
