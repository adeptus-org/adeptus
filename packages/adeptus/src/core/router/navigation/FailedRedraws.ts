import { Effect, Option } from "effect"
import { NavigationId } from "../../Ids"
import { Navigation } from "../../Navigation"
import { hasLayouts } from "../screen/Parts"
import type { ScreenData } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { CommitSteps } from "./Commits"

/** The screens whose place the route's failure takes. The failure itself, drawn without
 * layouts, is the last resort: what throws in it is only logged. */
const replaceable = (screen: ScreenData) =>
  Option.filter(
    Option.liftPredicate(screen, hasLayouts),
    (screen) => screen._tag !== "Failed" || screen.layouts.length > 0,
  )

/** A screen that could not be drawn again behind what it shows (new data, a component
 * whose ref changed) is drawn as its route's failure, as when a navigation to it
 * throws: what it drew before is no longer true. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { now, lastShown, replaceUndrawnWith } = yield* ScreenState
  const { drawDefect } = yield* CommitSteps
  const backend = yield* Navigation
  yield* replaceUndrawnWith((screenId, cause) =>
    Effect.gen(function* () {
      const base = yield* backend.currentUrl
      // Read before the screen is: a navigation that takes it from here on keeps it.
      const id = NavigationId.make(yield* lastShown)
      yield* Option.match(
        Option.filter(replaceable(now().screen), (shown) => shown.screenId === screenId),
        {
          onNone: () => Effect.logError("A part of the screen could not be drawn again", cause),
          onSome: ({ href, routeId, params, search }) =>
            drawDefect(id, new URL(href, base), { route: { id: routeId }, params, search }, cause),
        },
      )
    }),
  )
})
