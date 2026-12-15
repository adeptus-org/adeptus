import { Boolean as Bool, Clock, Context, Effect, Option, Tracer } from "effect"
import { pageOf } from "../router/screen/Parts"
import type { NavigationId } from "../Ids"
import type { RouterPhase } from "../journal/Event"
import { currentOperation } from "../journal/OperationContext"
import { RouterJournal } from "../journal/Journal"
import { disabled, type QueuePhase, type Timing } from "./RouterTiming"
import { resourceTiming } from "./ResourceTiming"

const make = (journal: RouterJournal, clock: Clock.Clock): Timing => {
  const timed = <A, E, R>(
    work: Effect.Effect<A, E, R>,
    phase: RouterPhase,
    queued: Option.Option<{ readonly phase: QueuePhase; readonly at: bigint }>,
    navigation: NavigationId | undefined,
    label: string | undefined,
  ) =>
    Effect.withFiber((fiber) => {
      const span = Option.getOrUndefined(Context.getOption(fiber.context, Tracer.ParentSpan))
      const record = (part: RouterPhase, from: bigint) => {
        const elapsed = clock.monotonicTimeNanosUnsafe() - from
        journal.record({
          _tag: "RouterPhaseRecorded",
          phase: part,
          seq: 0,
          at: clock.currentTimeMillisUnsafe(),
          millis: Math.max(0, Math.round(Number(elapsed) / 100_000) / 10),
          fiberId: fiber.id,
          ...currentOperation(fiber),
          ...(span && { traceId: span.traceId, spanId: span.spanId }),
          ...(navigation !== undefined && { navigation }),
          ...(label !== undefined && { label }),
        })
      }
      if (Option.isSome(queued)) record(queued.value.phase, queued.value.at)
      const start = clock.monotonicTimeNanosUnsafe()
      return Effect.ensuring(
        work,
        Effect.sync(() => record(phase, start)),
      )
    }).pipe(
      Effect.withSpan(
        `Router.${phase}`,
        {
          attributes: {
            ...(navigation !== undefined && { "router.navigation": navigation }),
            ...(label !== undefined && { "router.label": label }),
          },
        },
        { captureStackTrace: false },
      ),
    )
  return {
    measure: (work, phase, navigation, label) => timed(work, phase, Option.none(), navigation, label),
    screen: Option.some((navigation, reason, previous, next) =>
      journal.record({
        _tag: "ScreenIdentityRecorded",
        seq: 0,
        at: clock.currentTimeMillisUnsafe(),
        ...currentOperation(),
        navigation,
        reason,
        previousScreenId: previous.screenId,
        screenId: next.screenId,
        previousRoute: previous.routeId,
        nextRoute: next.routeId,
        previousKey: Option.getOrNull(Option.map(pageOf(previous), (page) => page.key)),
        nextKey: Option.getOrNull(Option.map(pageOf(next), (page) => page.key)),
      }),
    ),
    resources: resourceTiming(clock, journal),
    scheduled: (work, queue, phase, navigation, label) =>
      timed(work, phase, Option.some({ phase: queue, at: clock.monotonicTimeNanosUnsafe() }), navigation, label),
  }
}

/** Inspector measurements use their own clock intervals, never a pair of
 * adjacent journal entries. Synthetic events leave replay and stateAt intact.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const measurements = /*#__PURE__*/ Effect.flatMap(RouterJournal, (journal) =>
  Bool.match(journal.enabled, {
    onFalse: () => Effect.succeed(disabled),
    onTrue: () => Effect.map(Clock.Clock, (clock) => make(journal, clock)),
  }),
)
