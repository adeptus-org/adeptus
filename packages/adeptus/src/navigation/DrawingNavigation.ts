import { Context, Option } from "effect"

/** The navigation a screen is drawn for, as a renderer of the web reads it: what
 * started it (the link, or the form's submitter) and whether the browser drew a
 * transition for it already (a swipe back). The browser's history provides it to
 * the drawing of each screen it commits; elsewhere (a screen drawn by nobody's
 * navigation, a history in memory) there is none.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface Drawing {
  readonly source: Element | null
  readonly drawnByBrowser: boolean
}
/** The navigation the screen being drawn is drawn for, when the browser's history
 * committed one: none for a screen drawn by nobody's navigation.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const DrawingNavigation = /*#__PURE__*/ Context.Reference<Option.Option<Drawing>>("adeptus/DrawingNavigation", {
  defaultValue: () => Option.none(),
})

/** What the event that started a navigation says of its drawing. */
export const drawingOf = (event: NavigateEvent): Drawing => ({
  source: event.sourceElement ?? null,
  drawnByBrowser: event.hasUAVisualTransition,
})
