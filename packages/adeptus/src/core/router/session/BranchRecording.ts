import { Array as Arr, Cause, Duration, Effect, Exit, Match, Option } from "effect"
import type { Context } from "effect"
import type { RouteId } from "../../Ids"
import { JournalWriter } from "../../journal/Writer"
import type { Stopped } from "../../route/Branch"

/** Only the services introduced at this level belong to its event. */
const added = (before: Context.Context<never>, after: Context.Context<never>) =>
  Arr.match(
    Array.from(after.mapUnsafe.keys()).filter((key) => !before.mapUnsafe.has(key)),
    {
      onEmpty: () => ({}),
      onNonEmpty: (services) => ({ services }),
    },
  )

/** Time one level, including its providers, up to the point it opens or refuses.
 * Reusing an existing scope has no build time. */
export const make = /*#__PURE__*/ Effect.map(JournalWriter, ({ write }) => {
  const closed = (route: RouteId) => write({ _tag: "ScopeChanged", route, action: "closed" })
  const authorizedOnServer = (route: RouteId, href: string) =>
    write({ _tag: "GuardEvaluated", route, href, outcome: "reused" })
  const reused = (route: RouteId, before: Context.Context<never>, after: Context.Context<never>) =>
    write({ _tag: "ScopeChanged", route, action: "reused", ...added(before, after) })
  const checking = <A, R>(route: RouteId, href: string, run: Effect.Effect<A, Stopped, R>) =>
    Effect.onExit(run, (result) =>
      Exit.match(result, {
        onSuccess: () => write({ _tag: "GuardEvaluated", route, href, outcome: "allow" }),
        onFailure: (cause) =>
          Option.match(Cause.findErrorOption(cause), {
            onNone: () => Effect.void,
            onSome: (failure) =>
              Match.valueTags(failure, {
                Redirect: ({ href: target }) =>
                  write({ _tag: "GuardEvaluated", route, href, outcome: "redirect", target }),
                Refused: () => write({ _tag: "GuardEvaluated", route, href, outcome: "refuse" }),
              }),
          }),
      }),
    )
  // A session can end during acquisition. Record the acquired scope even
  // in that case, without misreporting the interruption as a refusal.
  const opening = <Services, R>(
    route: RouteId,
    before: Context.Context<Services>,
    run: Effect.Effect<Context.Context<Services>, Stopped, R>,
  ) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const [duration, result] = yield* Effect.timed(Effect.exit(restore(run)))
        yield* write({
          _tag: "ScopeChanged",
          route,
          action: "opened",
          millis: Duration.toMillis(duration),
          ...Exit.match(result, { onFailure: () => ({}), onSuccess: (after) => added(before, after) }),
        })
        return yield* result
      }),
    )
  return { closed, authorizedOnServer, reused, checking, opening }
})
