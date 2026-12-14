import { Array as Arr, Effect, Option } from "effect"
import type { RefreshRead } from "./RefreshReads"
import { matchOf, type MatchToken, type Mounted } from "../screen/Matches"

// The refreshes under way: cache notifications and direct reads can both rebind a
// resource while its page is being refreshed, and those jobs belong to the same
// request as the page.

export interface Refresh {
  /** The parts of the screen the refresh is for, by the match each was mounted for. */
  readonly parts: ReadonlySet<MatchToken>
  readonly read: RefreshRead
  readonly force: boolean
}

export const make = () => {
  const refreshes = new Set<Refresh>()
  /** Holds `refresh` as the latest for its parts for as long as the scope is open:
   * the earlier ones give up the keys it `includes`. */
  const during = (refresh: Refresh, includes: (key: string) => boolean) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        for (const earlier of refreshes) earlier.read.supersede(includes)
        refreshes.add(refresh)
      }),
      () => Effect.sync(() => void refreshes.delete(refresh)),
    )
  /** The latest refresh of the part of this match, if one is under way. */
  const latestFor = (part: Mounted): Option.Option<Refresh> =>
    Arr.findLast(Array.from(refreshes), (one) => one.parts.has(matchOf(part)))
  return { during, latestFor }
}
