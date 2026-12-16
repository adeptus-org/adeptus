import { Boolean as Bool, Context, Effect, Exit, Match, Option, Tracer } from "effect"
import type { Clock, Fiber } from "effect"
import { LoadAttempt } from "../store/LoadAttempt"
import * as FetchStatus from "./FetchStatus"
import type { NavigationId } from "../Ids"
import type { ReadDetails, ResourceReadRecorded } from "../journal/Event"
import type { RouterJournal } from "../journal/Journal"
import { currentOperation } from "../journal/OperationContext"
import { outcomeOf } from "../journal/Writer"
import type { Arrival } from "../router/firstscreen/Arrival"
import type { Loads } from "../router/reads/Loads"
import type { ResourceRead } from "../router/resources/ResourceReads"
import type { State } from "../router/screen/State"

type Sample = typeof ResourceReadRecorded.Type
type Detail = ReadDetails & Pick<Sample, "source" | "outcome" | "forced" | "storable" | "stale">

const sharedSource = { network: "shared", stored: "storage", cache: "cache", "stale-cache": "stale-cache" } as const

/** Time the producer inside its own fiber. Joining the same work cannot
 * turn one call to the transport into two network bars. */
export const resourceTiming =
  (clock: Clock.Clock, journal: RouterJournal) => (now: () => State, readKey: Loads["readKey"]) => {
    const navigationOf = (early: boolean) => {
      const state = now()
      return Bool.match(early, {
        onTrue: () => state.origin?.id ?? state.pending?.id ?? state.navigation,
        onFalse: () => state.navigation,
      })
    }
    const record = (
      name: string,
      read: ResourceRead,
      navigation: NavigationId | undefined,
      detail: Detail,
      timing: Option.Option<{ readonly fiber: Fiber.Fiber<unknown, unknown>; readonly start: bigint }>,
    ) => {
      const fiber = Option.getOrUndefined(Option.map(timing, (sample) => sample.fiber))
      const span = fiber && Option.getOrUndefined(Context.getOption(fiber.context, Tracer.ParentSpan))
      const elapsed = Option.match(timing, {
        onNone: () => 0n,
        onSome: ({ start }) => clock.monotonicTimeNanosUnsafe() - start,
      })
      journal.record({
        _tag: "ResourceReadRecorded",
        seq: 0,
        at: clock.currentTimeMillisUnsafe(),
        route: read.owner.route.id,
        resource: name,
        query: read.asked.source.definition.name,
        millis: Math.max(0, Math.round(Number(elapsed) / 100_000) / 10),
        ...(navigation !== undefined && { navigation }),
        ...(fiber && { fiberId: fiber.id }),
        ...(span && { traceId: span.traceId, spanId: span.spanId }),
        ...currentOperation(fiber),
        ...detail,
      })
    }
    const read = (name: string, entry: ResourceRead, forced: boolean, early: boolean) => {
      const navigation = navigationOf(early)
      return Effect.withFiber((reader) => {
        const started = clock.monotonicTimeNanosUnsafe()
        let produced = false
        return readKey(
          {
            ...entry,
            load: (signal) =>
              Effect.withFiber((producer) => {
                const attempt = Context.get(producer.context, LoadAttempt)
                produced = true
                const at = clock.monotonicTimeNanosUnsafe()
                return FetchStatus.capture(entry.load(signal), (exit, details) =>
                  Effect.sync(() => {
                    const freshness = Option.getOrUndefined(entry.freshness())
                    record(
                      name,
                      entry,
                      navigation,
                      {
                        source: "network",
                        outcome: outcomeOf(exit),
                        forced: attempt?.force ?? forced,
                        ...details,
                        ...(freshness && { storable: freshness.keep }),
                      },
                      Option.some({ fiber: producer, start: at }),
                    )
                  }),
                )
              }),
          },
          forced,
        ).pipe(
          Effect.onExit((exit) =>
            Bool.match(produced, {
              onTrue: () => Effect.void,
              onFalse: () =>
                Effect.sync(() => {
                  const answer = Option.getOrUndefined(Exit.getSuccess(exit))
                  record(
                    name,
                    entry,
                    navigation,
                    {
                      source: sharedSource[answer?.source ?? "network"],
                      outcome: outcomeOf(exit),
                      forced,
                      ...(answer && { storable: answer.storable, stale: answer.lifetime.freshFor <= 0 }),
                    },
                    Option.some({ fiber: reader, start: started }),
                  )
                }),
            }),
          ),
        )
      })
    }
    const stream = (name: string, entry: ResourceRead, wait: Effect.Effect<Arrival>) =>
      Effect.withFiber((fiber) => {
        const navigation = navigationOf(false)
        const started = clock.monotonicTimeNanosUnsafe()
        const heard = (outcome: Detail["outcome"]) =>
          Effect.sync(() =>
            record(name, entry, navigation, { source: "stream", outcome }, Option.some({ fiber, start: started })),
          )
        return Effect.tap(wait, (arrival) =>
          Match.value(arrival).pipe(
            Match.tag("Missing", "Scheduled", () => Effect.void),
            Match.tag("Failed", () => heard("failure")),
            Match.tag("Once", () =>
              Effect.sync(() =>
                record(
                  name,
                  entry,
                  navigation,
                  { source: "stream", outcome: "success", storable: false },
                  Option.some({ fiber, start: started }),
                ),
              ),
            ),
            Match.tag("Adopted", "Delivered", () => heard("success")),
            Match.exhaustive,
          ),
        )
      })
    const held = (name: string, entry: ResourceRead, source: "history" | "ssr" | "cache", stale: boolean) =>
      record(name, entry, navigationOf(true), { source, outcome: "success", stale }, Option.none())
    return { read, stream, held }
  }
