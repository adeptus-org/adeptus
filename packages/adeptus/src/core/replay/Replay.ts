import { Clock, Effect, Layer, MutableRef, Option } from "effect"
import { elapsedMillis } from "../effect/Elapsed"
import type { Scope } from "effect"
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
      next: (key) =>
        Option.flatMap(Option.fromUndefinedOr(queues.get(key)), (queue) => {
          const [first, ...rest] = MutableRef.get(queue)
          // The last answer stands for any call after the recording's.
          if (rest.length > 0) MutableRef.set(queue, rest)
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
  readonly navigate: (href: string, history: "push" | "replace") => Effect.Effect<unknown, unknown>
  readonly traverse: (href: string) => Effect.Effect<unknown, unknown>
  readonly submit: (
    href: string,
    intent: string,
    fields: Readonly<Record<string, string>>,
  ) => Effect.Effect<unknown, unknown>
}

/** Sends each input of the recording at its time, counted from the recording's start
 * and from now, and waits `settle` after the last for what it started.
 *
 * @since 0.1.0
 * @category Testing
 */
export const drive = (recording: Recording, router: Driven, settle = 1_000): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const origin = recording.events[0]?.at ?? 0
    const started = yield* Clock.monotonicTimeNanos
    const send = (input: Input) =>
      Effect.andThen(
        Effect.flatMap(Clock.monotonicTimeNanos, (now) =>
          Effect.sleep(Math.max(0, input.at - origin - elapsedMillis(started, now))),
        ),
        Effect.ignore(
          input._tag === "Navigate"
            ? router.navigate(input.href, input.history)
            : input._tag === "Traverse"
              ? router.traverse(input.href)
              : router.submit(input.href, input.intent, input.fields),
        ),
      )
    for (const input of inputsOf(recording)) {
      // Each in its own fiber, as the reader's were: one need not end before the next.
      yield* Effect.forkScoped(send(input))
    }
    yield* Effect.sleep(Math.max(0, (recording.events.at(-1)?.at ?? origin) - origin) + settle)
  })
