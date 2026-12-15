import { Cause, Match, Option, Predicate } from "effect"
import type { CauseEntry } from "./Event"

const tagOf = (value: unknown): Option.Option<string> =>
  Predicate.isObject(value) && "_tag" in value && Predicate.isString(value._tag)
    ? Option.some(value._tag)
    : Option.none()

const messageOf = (value: unknown): string => {
  if (Predicate.isString(value)) return value
  if (Predicate.isObject(value)) {
    if ("message" in value && Predicate.isString(value.message) && value.message.length > 0) return value.message
    const tag = tagOf(value)
    if (Option.isSome(tag)) return tag.value
    try {
      return JSON.stringify(value)
    } catch {
      return "[unserializable object]"
    }
  }
  return String(value)
}

const stackOf = (value: unknown): Option.Option<string> =>
  Predicate.isObject(value) && "stack" in value && Predicate.isString(value.stack)
    ? Option.some(value.stack.split("\n").slice(0, 8).join("\n"))
    : Option.none()

const entryFor = (kind: "fail" | "die", value: unknown): CauseEntry => ({
  kind,
  message: messageOf(value),
  ...Option.match(tagOf(value), { onNone: () => ({}), onSome: (tag) => ({ tag }) }),
  ...Option.match(stackOf(value), { onNone: () => ({}), onSome: (stack) => ({ stack }) }),
})

/**
 * Extracts a compact, JSON-serializable summary of an Effect `Cause`:
 * distinguishes typed domain failures (`fail`), unexpected defects (`die`),
 * and fiber interruptions (`interrupt`).
 */
export const summarizeCause = (cause: Cause.Cause<unknown>): ReadonlyArray<CauseEntry> =>
  cause.reasons.map((reason) =>
    Match.valueTags(reason, {
      Fail: ({ error }) => entryFor("fail", error),
      Die: ({ defect }) => entryFor("die", defect),
      Interrupt: ({ fiberId }) => ({
        kind: "interrupt" as const,
        message: fiberId !== undefined ? `Interrupted (fiber #${String(fiberId)})` : "Interrupted",
      }),
    }),
  )
