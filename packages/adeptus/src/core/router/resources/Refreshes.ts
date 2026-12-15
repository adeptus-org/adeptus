import { Array as Arr, Context, Effect, Option, Scope } from "effect"
import type { RefreshRead } from "./RefreshReads"
import { matchOf, type Mounted } from "../screen/Matches"
import type { MatchId } from "../../Ids"
import * as Wiring from "../../effect/Wiring"

// The refreshes under way: cache notifications and direct reads can both rebind a
// resource while its page is being refreshed, and those jobs belong to the same
// request as the page.

export interface Refresh {
  /** The parts of the screen the refresh is for, by the match each was mounted for. */
  readonly parts: ReadonlySet<MatchId>
  readonly read: RefreshRead
  readonly force: boolean
}

/** The refreshes of the screen under way. */
export interface Refreshes {
  /** Holds `refresh` as the latest for its parts for as long as the scope is open:
   * the earlier ones give up the keys it `includes`. */
  readonly during: (refresh: Refresh, includes: (key: string) => boolean) => Effect.Effect<void, never, Scope.Scope>
  /** The latest refresh of the part of this match, if one is under way. */
  readonly latestFor: (part: Mounted) => Option.Option<Refresh>
}

export const make = (): Refreshes => {
  const refreshes = new Set<Refresh>()
  const during = (refresh: Refresh, includes: (key: string) => boolean) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        for (const earlier of refreshes) earlier.read.supersede(includes)
        refreshes.add(refresh)
      }),
      () => Effect.sync(() => void refreshes.delete(refresh)),
    )
  const latestFor = (part: Mounted): Option.Option<Refresh> =>
    Arr.findLast(Array.from(refreshes), (one) => one.parts.has(matchOf(part)))
  return { during, latestFor }
}

/** The refreshes of the screen under way, shared by what binds a resource again and
 * what refreshes it. */
export class RefreshesUnderway
  extends /*#__PURE__*/ Context.Service<RefreshesUnderway, Refreshes>()("adeptus/router/RefreshesUnderway") {}

export const piece = /*#__PURE__*/ Wiring.piece(RefreshesUnderway, /*#__PURE__*/ Effect.sync(make))
