// A part of the screen says which match it was drawn for by its `MatchId`, a brand of
// its own: what the router's services of a part are asked by, never its params.
import type { Option } from "effect"
import { MatchId, ScreenId } from "../../src"
import type { LayoutScreen, ReadyScreen, RouterDrawing } from "../../src"

declare const drawing: RouterDrawing<never>
declare const page: typeof ReadyScreen.Type
declare const layout: LayoutScreen

export const ids: ReadonlyArray<MatchId> = [page.matchId, layout.matchId, MatchId.make(1)]
export const ofPage: Option.Option<unknown> = drawing.servicesOf(page)
export const ofLayout: Option.Option<unknown> = drawing.servicesOf(layout)

// @ts-expect-error The params of a part do not say which visit drew it.
export const byParams = drawing.servicesOf({ params: page.params })

// @ts-expect-error A screen's id is not a match's.
export const screenAsMatch: MatchId = ScreenId.make(1)
