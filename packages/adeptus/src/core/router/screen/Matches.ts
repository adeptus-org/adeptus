import { Equal } from "effect"

// Which match a part of the screen was mounted for, told apart one way everywhere.
//
// The router decodes a match's params once, as it matches an address, and every part
// of a screen, owner, binding and refresh made for that match holds that very value:
// its decoded params are the match's identity. Two visits to the same address are two
// matches, with params equal but not the same. Read only through `matchOf` and
// `sameMatch`: nothing else in the router compares a mounted match.

/** Anything made for one match: the match itself, a part of the screen drawn for it. */
export interface Mounted {
  readonly params: object
}

/** What tells the match a part was mounted for from any other: a key for a map. */
export type MatchToken = object

/** The match a part, an owner or a binding was made for. */
export const matchOf = (mounted: Mounted): MatchToken => mounted.params

/** Whether both were made for the same match: the same visit, not only the same address. */
export const sameMatch = (one: Mounted, other: Mounted): boolean => matchOf(one) === matchOf(other)

/** Whether both are for the same address of a level: params equal, whichever visit.
 * What decides whether a level keeps its services (`Providers`), not which match it is. */
export const sameAddress = (one: Mounted, other: Mounted): boolean => Equal.equals(one.params, other.params)
