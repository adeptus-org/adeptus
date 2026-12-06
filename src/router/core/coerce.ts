/**
 * The router's one type assertion, named so each use says why it holds.
 *
 * The router keeps its state as its schemas have it (`typeof RouterState.Type`),
 * with each route's own types (params, data, errors) as `unknown`, and runs every
 * route through `AnyRoute`. What it hands the app is that same value read as the
 * routes type it: the routes put it there, so it is what they say, but no checker
 * can follow a value through an array of routes of different types. Each call site
 * says which of these it is.
 */
export const unsafeCoerce = <B>(value: unknown): B => value as B
