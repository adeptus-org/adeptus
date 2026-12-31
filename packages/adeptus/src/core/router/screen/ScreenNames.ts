import { Context, Effect, MutableRef } from "effect"
import { RouteNotFound } from "../../errors"
import { type RouteId, ScreenId } from "../../Ids"
import type { InvalidMatch, Match } from "../../route/Route"
import { address } from "../reads/Addresses"
import type { Found, LayoutScreen, LoadingData, OriginErrorData, ScreenData } from "./State"
import * as Wiring from "../../effect/Wiring"

// What each screen is called: a number of its own, the later the greater, and the
// screens the router draws by itself (loading, not found, invalid, failed).

/** The route a failure is drawn for, at its address. */
export type FailedAt = Pick<Match, "params" | "search"> & { readonly route: { readonly id: RouteId } }

/** How the router names the screens it draws, and the screens it draws by itself. */
export interface Names {
  /** A new screen's id: the later the greater. */
  readonly nextScreen: () => ScreenId
  /** A route's screen while its data loads, with the layouts of the screen before that
   * it keeps (see `LoadingScreen`). */
  readonly loading: (url: URL, found: Found, layouts: ReadonlyArray<LayoutScreen>) => LoadingData
  readonly notFound: (url: URL) => ScreenData
  readonly invalid: (url: URL, found: InvalidMatch) => ScreenData
  readonly failed: (url: URL, at: FailedAt, error: OriginErrorData, layouts: ReadonlyArray<LayoutScreen>) => ScreenData
}

export const make = /*#__PURE__*/ Effect.sync((): Names => {
  const screens = MutableRef.make(0)
  const nextScreen = (): ScreenId => ScreenId.make(MutableRef.incrementAndGet(screens))

  /** `layouts`: those of the screen before that it keeps (see `LoadingScreen`). */
  const loading = (url: URL, found: Found, layouts: ReadonlyArray<LayoutScreen>): LoadingData => ({
    _tag: "Loading",
    screenId: nextScreen(),
    href: address(url),
    routeId: found.route.id,
    params: found.params,
    search: found.search,
    layouts,
  })
  const notFound = (url: URL): ScreenData => {
    const href = address(url)
    return { _tag: "NotFound", screenId: nextScreen(), href, routeId: null, error: new RouteNotFound({ href }) }
  }
  const invalid = (url: URL, found: InvalidMatch): ScreenData => ({
    _tag: "Invalid",
    screenId: nextScreen(),
    href: address(url),
    routeId: found.route.id,
    error: found.error,
  })
  const failed = (
    url: URL,
    at: FailedAt,
    error: OriginErrorData,
    layouts: ReadonlyArray<LayoutScreen>,
  ): ScreenData => ({
    _tag: "Failed",
    screenId: nextScreen(),
    href: address(url),
    routeId: at.route.id,
    params: at.params,
    search: at.search,
    error,
    layouts,
  })

  return { nextScreen, loading, notFound, invalid, failed }
})

/** How the router names the screens it draws: one numbering per router. */
export class ScreenNames extends /*#__PURE__*/ Context.Service<ScreenNames, Names>()("adeptus/router/ScreenNames") {}

export const piece = /*#__PURE__*/ Wiring.piece(ScreenNames, make)

/** The piece made alone, as a Layer. */
export const layer = /*#__PURE__*/ Wiring.layer(piece)
