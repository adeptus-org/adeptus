import { Context, Effect, MutableRef, Option, Scope } from "effect"
import * as Wiring from "../../effect/Wiring"
import type { MatchId } from "../../Ids"
import { matchOf, type Mounted } from "../screen/Matches"
import { shownMatches } from "../screen/Parts"
import { ScreenState } from "../screen/Screens"

// How long what the router keeps for a match lasts: its owner, its level's services.
//
// Each is kept by the match's id while something still needs it: an attempt that
// decides the match (a navigation, a preload, an action), the arrival of its data
// after its loading screen, or the screen on display, which shows it. Once nothing
// does, it is let go: as the last hold ends, or as anything new is kept.

/** What is kept for each match, by its id: let go once nothing keeps the match. */
export interface ByMatch<A> {
  readonly get: (match: Mounted) => Option.Option<A>
  /** Keeps `value` for the match, and lets go of what nothing keeps any more. */
  readonly set: (match: Mounted, value: A) => void
}

/** How long what the router keeps for a match lasts. */
export interface Holding {
  /** Keeps the match while the scope lasts. */
  readonly hold: (match: Mounted, scope: Scope.Scope) => Effect.Effect<void>
  /** A record kept by match, let go of as its matches are. */
  readonly byMatch: <A>() => ByMatch<A>
  /** How many matches anything is kept for: what a test of the letting go reads. */
  readonly size: () => number
}

/** What is kept for matches, let go once none of `shown` (the matches the screen on
 * display shows) nor any hold keeps them. */
export const make = (shown: () => ReadonlySet<MatchId>): Holding => {
  /** The holds on each match, by its id: an attempt, an arrival. */
  const holds = new Map<MatchId, number>()
  /** Every record kept by match, each let go of the same way. */
  const records = MutableRef.make<ReadonlyArray<Map<MatchId, unknown>>>([])
  /** Lets go of what nothing keeps: no hold, and not on the screen on display. */
  const sweep = () => {
    const showing = shown()
    for (const record of MutableRef.get(records)) {
      for (const id of record.keys()) if (!holds.has(id) && !showing.has(id)) record.delete(id)
    }
  }
  const release = (id: MatchId) =>
    Effect.sync(() => {
      const left = (holds.get(id) ?? 1) - 1
      if (left > 0) holds.set(id, left)
      else holds.delete(id)
      sweep()
    })
  const hold = (match: Mounted, scope: Scope.Scope): Effect.Effect<void> =>
    Effect.suspend(() => {
      const id = matchOf(match)
      holds.set(id, (holds.get(id) ?? 0) + 1)
      return Scope.addFinalizer(scope, release(id))
    })
  const byMatch = <A>(): ByMatch<A> => {
    const record = new Map<MatchId, A>()
    MutableRef.update(records, (all) => [...all, record])
    return {
      get: (match) => Option.fromUndefinedOr(record.get(matchOf(match))),
      set: (match, value) => {
        sweep()
        record.set(matchOf(match), value)
      },
    }
  }
  const size = () => new Set(MutableRef.get(records).flatMap((record) => [...record.keys()])).size
  return { hold, byMatch, size }
}

/** How long what the router keeps for a match lasts: one record of holds per router. */
export class MatchHolds extends /*#__PURE__*/ Context.Service<MatchHolds, Holding>()("adeptus/router/MatchHolds") {}

export const piece = /*#__PURE__*/ Wiring.piece(
  MatchHolds,
  /*#__PURE__*/ Effect.map(ScreenState, ({ now }) => make(() => shownMatches(now().screen))),
)

/** The piece made alone, as a Layer. */
export const layer = /*#__PURE__*/ Wiring.layer(piece)
