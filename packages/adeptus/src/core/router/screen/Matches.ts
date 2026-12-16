import { Context, Effect, Equal, Layer, Match as Matching, MutableRef } from "effect"
import * as Wiring from "../../effect/Wiring"
import { MatchId } from "../../Ids"
import type { Chain, DecodedAddress } from "../../route/Route"
import type { FoundChain } from "./State"

// Which match a part of the screen was mounted for, told apart one way everywhere.
//
// The router gives each match it makes an id of its own (`MatchId`), as it matches an
// address, and every part of a screen, owner, binding, refresh and branch made for that
// match carries that id: two visits to the same address are two matches, with params
// equal but ids not. Read only through `matchOf` and `sameMatch`: nothing else in the
// router compares a mounted match.

/** Anything made for one match: the match itself, a part of the screen drawn for it. */
export interface Mounted {
  readonly matchId: MatchId
}
export type MountedAddress = DecodedAddress & Mounted

/** The match a part, an owner or a binding was made for. */
export const matchOf = (mounted: Mounted): MatchId => mounted.matchId

/** Whether both were made for the same match: the same visit, not only the same address. */
export const sameMatch = (one: Mounted, other: Mounted): boolean => matchOf(one) === matchOf(other)

/** Whether both are for the same address of a level: params equal, whichever visit.
 * What decides whether a level keeps its services (`Providers`), not which match it is. */
export const sameAddress = (one: { readonly params: object }, other: { readonly params: object }): boolean =>
  Equal.equals(one.params, other.params)

/** How the router names the matches it makes: one numbering per router. */
export interface Numbering {
  readonly identifyAddress: (address: DecodedAddress) => MountedAddress
  /** The chain an address leads to, each decoded route of it a match with an id of its own. */
  readonly identify: (chain: Chain) => FoundChain
}

/** Numbers the matches of one router: the later the greater. */
export const make = /*#__PURE__*/ Effect.sync((): Numbering => {
  const made = MutableRef.make(0)
  const found = <A extends DecodedAddress>(match: A): A & Mounted => ({
    ...match,
    matchId: MatchId.make(MutableRef.incrementAndGet(made)),
  })
  const identify = ({ layouts, page }: Chain): FoundChain => ({
    layouts: layouts.map(found),
    page: Matching.valueTags(page, { Decoded: found, Invalid: (invalid) => invalid }),
  })
  return { identify, identifyAddress: found }
})

/** How the router names the matches it makes. */
export class MatchIds extends /*#__PURE__*/ Context.Service<MatchIds, Numbering>()("adeptus/router/MatchIds") {}

export const piece = (numbering: Numbering) => Wiring.piece(MatchIds, Effect.succeed(numbering))

/** The piece made alone, as a Layer. */
export const layer = (numbering: Numbering) => Layer.succeed(MatchIds, numbering)
