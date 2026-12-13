import { Array as Arr, Cause, Duration, Effect, Exit, Match, Option } from "effect"
import type { Context } from "effect"
import type { RouteId } from "../../Ids"
import { JournalWriter } from "../../journal/Writer"
import type { guardLevel } from "../../route/Guards"

/** Only the services introduced at this level belong to its event. */
const added = (before: Context.Context<never>, after: Context.Context<never>) =>
  Arr.match(Array.from(after.mapUnsafe.keys()).filter(key => !before.mapUnsafe.has(key)), {
    onEmpty: () => ({}),
    onNonEmpty: services => ({ services }),
  })

/** Time one level, including its providers, up to the point it opens or refuses.
 * Reusing an existing scope has no build time. */
export const make = Effect.map(JournalWriter, ({ write }) => {
  const closed = (route: RouteId) => write({ _tag: "ScopeChanged", route, action: "closed" })
  const reused = (route: RouteId, href: string, before: Context.Context<never>, after: Context.Context<never>) =>
    Effect.andThen(
      write({ _tag: "ScopeChanged", route, action: "reused", ...added(before, after) }),
      write({ _tag: "GuardEvaluated", route, href, outcome: "reused" }),
    )
  // A session can end while its guard is running. Record the acquired scope even
  // in that case, without misreporting the interruption as a refusal.
  const opening = <Services>(
    route: RouteId, href: string, before: Context.Context<Services>, run: ReturnType<typeof guardLevel<Services>>,
  ) => Effect.uninterruptibleMask(restore => Effect.gen(function*() {
    const [duration, result] = yield* Effect.timed(Effect.exit(restore(run)))
    yield* write({
      _tag: "ScopeChanged", route, action: "opened", millis: Duration.toMillis(duration),
      ...Exit.match(result, { onFailure: () => ({}), onSuccess: after => added(before, after) }),
    })
    yield* Exit.match(result, {
      onSuccess: () => write({ _tag: "GuardEvaluated", route, href, outcome: "allow" }),
      onFailure: cause => Option.match(Cause.findErrorOption(cause), {
        onNone: () => Effect.void,
        onSome: failure => Match.valueTags(failure, {
          Redirect: ({ href: target }) => write({ _tag: "GuardEvaluated", route, href, outcome: "redirect", target }),
          Refused: () => write({ _tag: "GuardEvaluated", route, href, outcome: "refuse" }),
        }),
      }),
    })
    return yield* result
  }))
  return { closed, reused, opening }
})
