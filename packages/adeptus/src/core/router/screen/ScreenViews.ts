import { Boolean as Bool, Effect, Fiber, Result, Scope } from "effect"
import type { NavigationId } from "../../Ids"
import type { Timing } from "../../inspector/RouterTiming"
import type { ViewUnavailable } from "../../errors"
import type { BranchAnswer } from "../reads/Shapes"
import type { ChainLoaded } from "../reads/BranchReads"
import type { Drawing } from "./Drawing"
import type { Found, OriginErrorData } from "./State"

// The views a navigation's screen is drawn with, asked for beside its data, and what
// the screen waits for of them.

/** A view asked for: had, or why it could not be. */
export type Prepared = Fiber.Fiber<Result.Result<void, ViewUnavailable>>

/** The ready views of a screen, asked for apart: its page's, without which no screen
 * is Ready, and its layouts'. */
export interface Views {
  readonly page: Prepared
  readonly layouts: Prepared
}

/** What a navigation draws: the page's data with its views, or the level that failed
 * and why (its load, or views that could not be had). */
export type Drawable = Result.Result<BranchAnswer, { readonly at: Found; readonly error: OriginErrorData }>

/** A view's failure, once it is known; never, if it is had. */
export const failureOf = (prepared: Prepared): Effect.Effect<ViewUnavailable> =>
  Effect.flatMap(Fiber.join(prepared), Result.match({ onFailure: Effect.succeed, onSuccess: () => Effect.never }))

/** The first view of the screen that cannot be had; never, if all are. */
export const firstFailure = (views: Views): Effect.Effect<ViewUnavailable> =>
  Effect.raceFirst(failureOf(views.page), failureOf(views.layouts))

const viewFailure = (prepared: Prepared): Effect.Effect<Result.Result<void, ViewUnavailable>> =>
  Effect.map(failureOf(prepared), Result.fail)

/** A screen waits for all its views, and what it fails with: any of them while it can
 * still be held at its origin. One that cannot draws without a layout's (it stands
 * aside, its page drawn in its place, until a later screen has it), never without its
 * page's. */
export const waitFor = (views: Views, held: boolean): Effect.Effect<Result.Result<void, ViewUnavailable>> =>
  Bool.match(held, {
    // Held: the first view that cannot be had is the answer, the others not waited for.
    onTrue: () =>
      Effect.raceAll([
        viewFailure(views.page),
        viewFailure(views.layouts),
        Effect.map(Effect.all([Fiber.join(views.page), Fiber.join(views.layouts)]), ([page, layouts]) =>
          Result.flatMap(page, () => layouts),
        ),
      ]),
    // Not held: every view is waited for, but only the page's failure keeps it from drawing.
    onFalse: () => Effect.map(Effect.all([Fiber.join(views.page), Fiber.join(views.layouts)]), ([page]) => page),
  })

/** Only data that came waits for its views: a failure is drawn without them. */
export const drawable = (
  found: Found,
  chain: ChainLoaded,
  views: Effect.Effect<Result.Result<void, ViewUnavailable>>,
): Effect.Effect<Drawable> =>
  Result.match(chain.outcome, {
    onFailure: (failure) => Effect.succeed<Drawable>(Result.fail(failure)),
    onSuccess: (answer) =>
      Effect.map(views, Result.mapBoth({ onSuccess: () => answer, onFailure: (error) => ({ at: found, error }) })),
  })

/** Asks for the ready views of a screen. They load beside the data in the router's
 * scope, so what a navigation no longer waits for goes on loading for a retry. */
export const ready = /*#__PURE__*/ Effect.fnUntraced(function* (
  prepare: Drawing["prepare"],
  scope: Scope.Scope,
  found: Found,
  layouts: ReadonlyArray<Found>,
  timing: Timing,
  navigation: NavigationId,
): Effect.fn.Return<Views> {
  const page = yield* Effect.forkIn(
    timing.scheduled(
      Effect.result(prepare({ routeIds: [found.route.id], state: "ready" })),
      "views-queue",
      "views-prepare",
      navigation,
      "page",
    ),
    scope,
  )
  const levels = yield* Effect.forkIn(
    timing.scheduled(
      Effect.result(prepare({ routeIds: layouts.map((layout) => layout.route.id), state: "ready" })),
      "views-queue",
      "views-prepare",
      navigation,
      "layouts",
    ),
    scope,
  )
  return { page, layouts: levels }
})
