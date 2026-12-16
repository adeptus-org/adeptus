import { Boolean as Bool, Cause, Effect, Match as Matching, Option, Schema } from "effect"
import type { RouteId } from "../../Ids"
import * as Query from "../../query/Query"
import { checkedFailure } from "../../ResultContract"
import { LoadDefect, LoadFailed } from "../../errors"
import { Redirect } from "../../route/Redirect"
import type { ErrorPlacement } from "../../route/Route"
import type { Found, LoadErrorData, OriginErrorData } from "./State"

// What a route's failure is, and where it is drawn.

/** A load's failure as its route's typed load error: the error its loader failed
 * with, or the defect it died of. */
export const loadErrorOf = (routeId: RouteId, cause: Cause.Cause<unknown>): LoadErrorData =>
  Option.match(Cause.findErrorOption(cause), {
    onSome: (error): LoadErrorData => new LoadFailed({ routeId, error }),
    onNone: (): LoadErrorData => new LoadDefect({ routeId, cause }),
  })

/** The redirect a load of its own failed with (`Route.redirect`), if it is one: the
 * router follows it, as it does a guard's, and never draws it. */
export const redirectIn = (error: OriginErrorData): Option.Option<Redirect> =>
  Option.liftPredicate(
    error,
    (one): one is Extract<OriginErrorData, { readonly _tag: "LoadFailed" }> => one._tag === "LoadFailed",
  ).pipe(
    Option.map((failed) => failed.error),
    Option.filter(Schema.is(Redirect)),
  )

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

/** A producer's expected failure, as the receiving resource may expose it. */
export const resourceFailure = (
  error: unknown,
  routeId: RouteId,
  query: Query.Metadata,
): Effect.Effect<LoadErrorData> =>
  Effect.flip(checkedFailure(query, error).pipe(Effect.catchCause(asLoadError(routeId))))

/** A shared resource is delivered under the receiving route's id and error schema. */
export const resourceAnswer = <A>(answer: Effect.Effect<A, LoadErrorData>, routeId: RouteId, query: Query.Metadata) =>
  Effect.catchTags(answer, {
    LoadFailed: ({ error }) => Effect.flatMap(resourceFailure(error, routeId, query), Effect.fail),
    LoadDefect: ({ cause }) => Effect.fail(new LoadDefect({ routeId, cause })),
  })
