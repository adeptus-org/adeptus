import { Match, Option } from "effect"
import type { ScreenReason } from "../../journal/Event"
import { pathOf } from "../reads/Addresses"
import { sameLayouts } from "./Parts"
import { sameAddress } from "./Matches"
import type { Found, LayoutScreen, ScreenData } from "./State"

interface Destination {
  readonly found: Found
  readonly first: boolean
  readonly reloads: boolean
  readonly pageKey: string
  readonly href: string
  readonly url: URL
}

/** Whether only the query of an address changed: the same path, another search. */
const searchOnly = (from: string, to: Pick<Destination, "href" | "url">) =>
  new URL(from, to.url).pathname === to.url.pathname && pathOf(from) !== pathOf(to.href)

/** A query-only change can keep a page's owner, even when its data is read
 * from that query: the page is told its new data and key in place, and keeps
 * what it holds of its own (a field being typed in, its focus). A retained view
 * must never keep services from a different page or parent scope. */
export const pageIdentity = (
  previous: ScreenData,
  to: Destination,
  layouts: ReadonlyArray<LayoutScreen>,
): ScreenReason =>
  Match.value(previous).pipe(
    Match.withReturnType<ScreenReason>(),
    Match.when(
      () => to.first,
      () => "initial",
    ),
    Match.when(
      () => to.reloads,
      () => "reload",
    ),
    Match.tag("Ready", (page) =>
      Match.value(page).pipe(
        Match.withReturnType<ScreenReason>(),
        Match.when(
          (page) => page.routeId !== to.found.route.id,
          () => "route-changed",
        ),
        Match.when(
          (page) => page.key !== to.pageKey && !searchOnly(page.href, to),
          () => "key-changed",
        ),
        Match.when(
          (page) => pathOf(page.href) === pathOf(to.href),
          () => "same-address",
        ),
        Match.when(
          (page) => new URL(page.href, to.url).pathname !== to.url.pathname,
          () => "path-changed",
        ),
        Match.when(
          (page) => !sameLayouts(page.layouts, layouts),
          () => "layouts-changed",
        ),
        Match.when(
          (page) => Option.isSome(to.found.route.provides) && !sameAddress(page, to.found),
          () => "scope-changed",
        ),
        Match.orElse(() => "reused"),
      ),
    ),
    Match.orElse(() => "screen-changed"),
  )
