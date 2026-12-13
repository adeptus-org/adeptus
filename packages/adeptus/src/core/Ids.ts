import { Schema } from "effect"

/**
 * What names things in the router, each said once: every schema and every signature
 * that holds one of these ids holds this one, so what an id is can only be said here.
 *
 * The three the router makes itself are counters, and so all numbers: branded, a
 * screen's id is not a navigation's nor a run's to the compiler, though each is a
 * plain number as it runs, in the state, in a log, on the wire.
 */

/**
 * A route's id: the name its definition gives it (`Route.define(path, { id })`), the
 * same at every address of the route. The app writes it, so it is not branded: read
 * through a router typed by its routes, it is each route's own literal (`Rt["id"]`),
 * which says more than a brand would, and is the key of what is said by route (the
 * views' table, the pages). Here it is any route's, as the router's schemas hold it.
 */
export const RouteId = Schema.String
export type RouteId = typeof RouteId.Type

/** The serializable name of a data entry. Routes and queries derive it.
 * A CacheKey additionally carries the contract needed to mutate the entry. */
export const DataKey = Schema.String.pipe(Schema.brand("DataKey"))
export type DataKey = typeof DataKey.Type

/**
 * A screen the router shows: another for each screen drawn, the later the greater,
 * and the same while one is updated in place (its data loaded again, its query
 * changed). What tells a renderer whether to draw anew.
 */
export const ScreenId = Schema.Number.pipe(Schema.brand("ScreenId"))
export type ScreenId = typeof ScreenId.Type

/** A navigation the router decides: each has its own, the later the greater. What
 * `origin.id` is, so an element knows the navigation it started from another's. */
export const NavigationId = Schema.Number.pipe(Schema.brand("NavigationId"))
export type NavigationId = typeof NavigationId.Type

/** A run of an action: each submission has its own, the later the greater. */
export const RunId = Schema.Number.pipe(Schema.brand("RunId"))
export type RunId = typeof RunId.Type
