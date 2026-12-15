import { Effect, Ref, Result } from "effect"
import type { Scope } from "effect"
import type { Blocker, NavigationAttempt, RouterInfo } from "../core/Navigation"

// The blockers of one history: each held for as long as the scope that registered it.

/** One registration: its own entry, so the same function registered twice is let go of
 * once per scope. */
interface Registered {
  readonly blocker: Blocker
}

/** The blockers registered with a history, and whether they refuse a navigation now. */
export interface Blockers {
  /** Holds `blocker` until the scope closes; `held` runs once it is registered, and its
   * release once it is let go (a listener of the page's, say). */
  readonly register: (
    blocker: Blocker,
    held: Effect.Effect<void, never, Scope.Scope>,
  ) => Effect.Effect<void, never, Scope.Scope>
  /** Whether any blocker refuses this navigation. One that throws refuses it: what it
   * guarded is kept. */
  readonly blocks: (attempt: NavigationAttempt) => boolean
}

/** Whether the blockers are not asked about a navigation: the router asked them already
 * (`unblocked`), or it follows up one they let through (a guard's redirect, where a
 * saved action leads). */
export const passesBlockers = (info: RouterInfo): boolean =>
  info.unblocked === true || (info.redirects ?? 0) > 0 || info.afterAction === true

/** Asks one blocker: a blocker that throws refuses the navigation. */
export const refuses = (blocker: Blocker, attempt: NavigationAttempt): boolean =>
  Result.getOrElse(
    Result.try(() => blocker(attempt)),
    () => true,
  )

export const make: Effect.Effect<Blockers> = /*#__PURE__*/ Effect.map(
  /*#__PURE__*/ Ref.make<ReadonlyArray<Registered>>([]),
  (registered) => ({
    register: (blocker, held) =>
      Effect.andThen(
        Effect.acquireRelease(
          Effect.suspend(() => {
            const entry: Registered = { blocker }
            return Effect.as(
              Ref.update(registered, (all) => [...all, entry]),
              entry,
            )
          }),
          (entry) => Ref.update(registered, (all) => all.filter((one) => one !== entry)),
        ),
        held,
      ),
    blocks: (attempt) => Ref.getUnsafe(registered).some(({ blocker }) => refuses(blocker, attempt)),
  }),
)
