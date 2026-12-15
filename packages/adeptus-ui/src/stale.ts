import { Effect } from "effect"
import type { Duration, Scope } from "effect"
import type { Runner } from "./callbacks"

/** How long a changed control waits for a draw before it says it was not drawn. */
export const staleAfter: Duration.Input = "1 second"

/**
 * Notices a scoped control that changed while its parts were on the page but
 * was not drawn again: the component that draws it does not follow its tick.
 * It says so once per control, in the log.
 */
export const makeStaleWatch = (id: string, runner: Runner) => {
  let draws = 0
  let mounted = 0
  let checking = false
  let warned = false

  const check = (before: number) =>
    Effect.suspend(() => {
      checking = false
      if (draws !== before || mounted === 0) return Effect.void
      warned = true
      return Effect.logWarning(
        `The control "${id}" changed, but nothing drew it again, so the page shows its old state. ` +
          `Follow its tick in the Page.component that draws it, for example follows: () => ({ control: handle.tick }).`,
      )
    })

  return {
    /** A part of the control was drawn. */
    drew: () => {
      draws += 1
    },
    /** A part of the control is on the page while this scope is open. */
    mounted: Effect.acquireRelease(
      Effect.sync(() => {
        mounted += 1
      }),
      () =>
        Effect.sync(() => {
          mounted -= 1
        }),
    ) satisfies Effect.Effect<void, never, Scope.Scope>,
    /** The control changed on its own, from a person or its api. */
    changed: () => {
      if (checking || warned) return
      checking = true
      runner.report(Effect.delay(check(draws), staleAfter))
    },
  }
}
