import { Boolean as Bool, Cause, Effect, Match as Matching, Option } from "effect"
import type { RouteId } from "../Ids"
import { LoadDefect, LoadFailed } from "../errors"
import type { ErrorPlacement } from "../Route"
import type { Found, LoadErrorData, OriginErrorData } from "./State"

// What a route's failure is, and where it is drawn.

/** A load's failure as its route's typed load error: the error its loader failed
 * with, or the defect it died of. */
export const loadErrorOf = (routeId: RouteId, cause: Cause.Cause<unknown>): LoadErrorData =>
  Option.match(Cause.findErrorOption(cause), {
    onSome: (error): LoadErrorData => new LoadFailed({ routeId, error }),
    onNone: (): LoadErrorData => new LoadDefect({ routeId, cause }),
  })

/** Where a route's failure is drawn: where the route says for an error of its own,
 * at the origin for views that could not be had, at the destination for a defect. */
export const placementOf = (at: Found, error: OriginErrorData): ErrorPlacement =>
  Matching.value(error).pipe(
    Matching.tag("LoadFailed", (failed) => at.route.placementOf(failed.error)),
    Matching.tag("ViewUnavailable", (): ErrorPlacement => "origin"),
    Matching.orElse((): ErrorPlacement => "destination"),
  )

/** A load's failure as its route's typed load error; an interruption stays one. */
export const asLoadError = (routeId: RouteId) => (cause: Cause.Cause<unknown>) =>
  Bool.match(Cause.hasInterruptsOnly(cause), {
    onTrue: () => Effect.interrupt,
    onFalse: () => Effect.fail(loadErrorOf(routeId, cause)),
  })
