import { Clock, Effect, Layer, Match, MutableRef, Option } from "effect"
import { elapsedMillis } from "../effect/Elapsed"
import type { Scope } from "effect"
import { IncompleteRecording, scenario } from "./Scenario"
import { RecordedAnswers } from "./Answers"
import { answersOf, inputsOf } from "./Recording"
import type { Input, Recording } from "./Recording"

/**
 * A recording played again: its loaders answered as they were, by key and in order,
 * and its inputs sent at the times they were. Whatever runs the router (a test, with
 * memory navigation and a test clock) provides `answers` and drives `inputs`: what it
 * journals then is what the router does with the same session today.
 *
 * @since 0.1.0
 * @category Testing
 */
export const answers = (recording: Recording): Layer.Layer<never> =>
  Layer.sync(RecordedAnswers, () => {
    const queues = new Map(Array.from(answersOf(recording), ([key, list]) => [key, MutableRef.make(list)] as const))
    return {
      missing: (key) => Effect.fail(new IncompleteRecording({ message: `Missing recorded answer for ${key}` })),
      next: (key) =>
        Option.flatMap(Option.fromUndefinedOr(queues.get(key)), (queue) => {
          const [first, ...rest] = MutableRef.get(queue)
          MutableRef.set(queue, rest)
          return Option.fromUndefinedOr(first)
        }),
    }
  })

/** What a replay asks of the router it drives: a router's own operations.
 *
 * @since 0.1.0
 * @category Testing
 */
export interface Driven {
  /** Pass the router store's expire operation for recordings with external invalidations. */
  readonly invalidate?: (keys: ReadonlyArray<string>) => Effect.Effect<unknown, unknown>
  readonly navigate: (href: string, history: "push" | "replace") => Effect.Effect<unknown, unknown>
  readonly reload?: () => Effect.Effect<unknown, unknown>
  readonly traverse: (href: string) => Effect.Effect<unknown, unknown>
  readonly submit: (
    href: string,
    intent: string,
    fields: Readonly<Record<string, string>>,
  ) => Effect.Effect<unknown, unknown>
}

/** Sends each input of the recording at its time, counted from the recording's start
 * and from now. Pass TestClock.adjust to advance virtual time through the
 * recording and its settling interval in a single step.
 *
 * @since 0.1.0
 * @category Testing
 */
export const drive = (
  source: Recording,
  router: Driven,
  settle = 1_000,
  advance: (millis: number) => Effect.Effect<void> = Effect.sleep,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const recording = scenario(source)
    const origin = recording.events[0]?.at ?? 0
    const started = yield* Clock.monotonicTimeNanos
    const send = (input: Input) =>
      Effect.andThen(
        Effect.flatMap(Clock.monotonicTimeNanos, (now) =>
          Effect.sleep(Math.max(0, input.at - origin - elapsedMillis(started, now))),
        ),
        Effect.ignore(
          Match.valueTags(input, {
            Invalidate: (batch) => router.invalidate?.(batch.keys) ?? Effect.void,
            Navigate: (nav) => router.navigate(nav.href, nav.history),
            Reload: (nav) => router.reload?.() ?? router.navigate(nav.href, "replace"),
            Traverse: (nav) => router.traverse(nav.href),
            Submit: (action) => router.submit(action.href, action.intent, action.fields),
          }),
        ),
      )
    for (const input of inputsOf(recording)) {
      // Each in its own fiber, as the reader's were: one need not end before the next.
      yield* Effect.forkScoped(send(input), { startImmediately: true })
    }
    yield* advance(Math.max(0, (recording.events.at(-1)?.at ?? origin) - origin) + settle)
  })
