import { Context, Effect, Layer, MutableRef } from "effect"
import { RouteNotFound } from "../../errors"
import { ScreenId } from "../../Ids"
import type { InvalidMatch, Match } from "../../route/Route"
import { address } from "../reads/Addresses"
import type { Found, LayoutScreen, LoadingData, OriginErrorData, ScreenData } from "./State"

// What each screen is called: a number of its own, the later the greater, and the
// screens the router draws by itself (loading, not found, invalid, failed).

export const make = Effect.sync(() => {
  const screens = MutableRef.make(0)
  const nextScreen = (): ScreenId => ScreenId.make(MutableRef.incrementAndGet(screens))

  /** `layouts`: those of the screen before that it keeps (see `LoadingScreen`). */
  const loading = (url: URL, found: Found, layouts: ReadonlyArray<LayoutScreen>): LoadingData =>
    ({ _tag: "Loading", screenId: nextScreen(), href: address(url), routeId: found.route.id, params: found.params, search: found.search, layouts })
  const notFound = (url: URL): ScreenData => {
    const href = address(url)
    return { _tag: "NotFound", screenId: nextScreen(), href, routeId: null, error: new RouteNotFound({ href }) }
  }
  const invalid = (url: URL, found: InvalidMatch): ScreenData =>
    ({ _tag: "Invalid", screenId: nextScreen(), href: address(url), routeId: found.route.id, error: found.error })
  const failed = (url: URL, at: Match, error: OriginErrorData, layouts: ReadonlyArray<LayoutScreen>): ScreenData =>
    ({ _tag: "Failed", screenId: nextScreen(), href: address(url), routeId: at.route.id, params: at.params, search: at.search, error, layouts })

  return { nextScreen, loading, notFound, invalid, failed }
})

/** How the router names the screens it draws: one numbering per router. */
export class ScreenNames extends Context.Service<ScreenNames, Effect.Success<typeof make>>()("adeptus/router/ScreenNames") {}

export const layer = Layer.effect(ScreenNames, make)
