import { Schema } from "effect"

/**
 * What names things in the router, each said once: every schema and every signature
 * that holds one of these ids holds this one, so what an id is can only be said here.
 *
 * The three the router makes itself are counters, and so all numbers: branded, a
 * screen's id is not a navigation's nor a run's to the compiler, though each is a
 * plain number as it runs, in the state, in a log, on the wire.
 */

/** A mounted route's stable identity across requests and navigations. The
 * tree derives it from the full pattern and role unless the app names it.
 *
 * @since 0.1.0
 * @category Models
 */
export const RouteId = Schema.String
export type RouteId = typeof RouteId.Type

/** The serializable name of a data entry. Routes and queries derive it.
 * A CacheKey additionally carries the contract needed to mutate the entry.
 *
 * @since 0.1.0
 * @category Models
 */
export const DataKey = /*#__PURE__*/ Schema.String.pipe(/*#__PURE__*/ Schema.brand("DataKey"))
export type DataKey = typeof DataKey.Type

/**
 * A screen the router shows: another for each screen drawn, the later the greater,
 * and the same while one is updated in place (its data loaded again, its query
 * changed). What tells a renderer whether to draw anew.
 *
 * @since 0.1.0
 * @category Models
 */
export const ScreenId = /*#__PURE__*/ Schema.Number.pipe(/*#__PURE__*/ Schema.brand("ScreenId"))
export type ScreenId = typeof ScreenId.Type

/**
 * A match the router mounts: another for each time an address is matched to a route
 * (each visit, even of the same address), and the same for every part of the screen,
 * owner and branch made for that match. What tells which match a part was drawn for.
 *
 * @since 0.2.0
 * @category Models
 */
export const MatchId = /*#__PURE__*/ Schema.Number.pipe(/*#__PURE__*/ Schema.brand("MatchId"))
export type MatchId = typeof MatchId.Type

/** A navigation the router decides: each has its own, the later the greater. What
 * `origin.id` is, so an element knows the navigation it started from another's.
 *
 * @since 0.1.0
 * @category Models
 */
export const NavigationId = /*#__PURE__*/ Schema.Number.pipe(/*#__PURE__*/ Schema.brand("NavigationId"))
export type NavigationId = typeof NavigationId.Type

/** A run of an action: each submission has its own, the later the greater.
 *
 * @since 0.1.0
 * @category Models
 */
export const RunId = /*#__PURE__*/ Schema.Number.pipe(/*#__PURE__*/ Schema.brand("RunId"))
export type RunId = typeof RunId.Type
