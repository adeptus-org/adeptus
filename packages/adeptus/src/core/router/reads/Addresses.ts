import { Array as Arr, Option, String as Str } from "effect"
import { DataKey } from "../../Ids"
import { RouteNotMounted } from "../../errors"
import { key as schemaKey, routeKey, type CacheKey } from "../../cache/CacheKey"
import { bindingOf } from "../../route/Queries"
import { dataCodecOf } from "./Queries"
import type { DecodedMatch } from "../../route/Route"
import type { Found, Part } from "../screen/State"

// How the router names what it keeps: an address, its data's key, a resource's key, an intent's runs.

export const address = (url: URL) => url.pathname + url.search + url.hash

/** An address without its fragment, as screens are told apart. */
export const pathOf = (href: string) => Arr.headNonEmpty(Str.split(href, "#"))

export const dataKeyOf = (found: DecodedMatch, url: URL) =>
  Option.match(bindingOf(found.prepared), {
    onSome: ({ key }) => key,
    onNone: () => found.route.keyOf(found.params, url, found.search),
  })

export const resourceKeyOf = (dataKey: DataKey, name: string) => DataKey.make(`${dataKey}#${name}`)

/** What names an intent's runs in the state's `actions`: the page's path and the
 * intent. By path, so whatever query the page was opened with: a form posts to its
 * page's path. Said here once, for the router that writes it and whoever reads it. */
export const actionKeyOf = (url: URL, intent: string): string => `${url.pathname}#${intent}`

export type ViewPart = Pick<Part, "routeId" | "key" | "matchId">
export type ViewKey = (part: ViewPart) => CacheKey<unknown>

/** Recover the exact contract the owner resolved. A redraw never calls the
 * declaration again, even for a reused layout or an asynchronous key. */
export const viewKeys =
  (shown: (part: ViewPart) => Option.Option<Found>): ViewKey =>
  (part) => {
    const owner = Option.filter(
      shown(part),
      (found) =>
        found.route.id === part.routeId && !Option.exists(bindingOf(found.prepared), ({ key }) => key !== part.key),
    )
    const found = Option.getOrThrowWith(owner, () => new RouteNotMounted({ routeId: part.routeId }))
    return Option.match(dataCodecOf(found), {
      onSome: (codec) => schemaKey(part.key, codec),
      onNone: () => routeKey(part.key, found.route.descriptor),
    })
  }
