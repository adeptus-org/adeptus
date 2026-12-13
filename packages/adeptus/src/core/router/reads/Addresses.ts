import { Array as Arr, Option, String as Str } from "effect"
import { DataKey } from "../../Ids"
import { RouteNotMounted } from "../../errors"
import { dataKeyOfMatch } from "../../cache/CacheKey"
import { flatten } from "../../route/Route"
import type { MountedRoute, Values } from "../../route/Route"
import type { Found } from "../screen/State"

// How the router names what it keeps: an address, its data's key, a resource's key, an intent's runs.

export const address = (url: URL) => url.pathname + url.search + url.hash

/** An address without its fragment, as screens are told apart. */
export const pathOf = (href: string) => Arr.headNonEmpty(Str.split(href, "#"))

export const dataKeyOf = (found: Found, url: URL) => found.route.keyOf(found.params, url, found.search)

export const resourceKeyOf = (dataKey: DataKey, name: string) => DataKey.make(`${dataKey}#${name}`)

/** What names an intent's runs in the state's `actions`: the page's path and the
 * intent. By path, so whatever query the page was opened with: a form posts to its
 * page's path. Said here once, for the router that writes it and whoever reads it. */
export const actionKeyOf = (url: URL, intent: string): string => `${url.pathname}#${intent}`

/** Recover the write capability for the exact match being drawn, using its resolved
 * string key even when the address encoder is asynchronous. */
export const viewKeys = (mounted: ReadonlyArray<MountedRoute>) => {
  const routes = new Map(flatten(mounted).map((route) => [route.id, route]))
  return (part: { readonly routeId: string; readonly key: DataKey; readonly params: Values; readonly search: Values }, url: URL) => {
    // A screen's part is of a route of the tree its state was decided in: one that is
    // not is a defect of the router, said as the route it names.
    const route = Option.getOrThrowWith(Option.fromUndefinedOr(routes.get(part.routeId)), () => new RouteNotMounted({ routeId: part.routeId }))
    return route[dataKeyOfMatch](part.key, part.params, url, part.search)
  }
}
