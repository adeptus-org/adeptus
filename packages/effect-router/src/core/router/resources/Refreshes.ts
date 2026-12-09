import { Array as Arr, Effect, Option } from "effect"
import type { RefreshRead } from "./RefreshReads"

// The refreshes under way: cache notifications and direct reads can both rebind a
// resource while its page is being refreshed, and those jobs belong to the same
// request as the page.

export interface Refresh {
  /** The parts of the screen the refresh is for, by their params. */
  readonly parts: ReadonlySet<object>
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
  /** The latest refresh of the part with these params, if one is under way. */
  const latestFor = (params: object): Option.Option<Refresh> =>
    Arr.findLast(Array.from(refreshes), (one) => one.parts.has(params))
  return { during, latestFor }
}
