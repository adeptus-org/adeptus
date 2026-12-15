import { Context, Option, Schema } from "effect"

/**
 * How the browser's history holds a navigation until its data is ready, before the URL
 * moves:
 *
 * - `native`: the browser's own deferred commit, `intercept({ precommitHandler })`
 *   (Chromium 141+). The address bar, the tab's spinner and the stop button are the
 *   browser's for as long as the load takes.
 * - `emulated`: for a browser with the Navigation API and no precommit handler
 *   (Safari 26.2). The `navigate` event is cancelled with `preventDefault()`, the data
 *   is loaded with the URL still where it was, and then the same navigation is made
 *   again, marked in `info`, and intercepted to commit at once. Two things differ
 *   from `native`: the browser has no navigation under way while the data loads, so
 *   its stop button stops nothing (Escape does: the router cancels the pending one);
 *   and the cancelled first navigation fires the window's `navigateerror` with an
 *   `AbortError`, which is the emulation's own and no failure of the app.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const CommitMode = /*#__PURE__*/ Schema.Literals(["native", "emulated"])
export type CommitMode = typeof CommitMode.Type

/** The browser has no Navigation API. Every engine has shipped it (Safari in 26.2).
 *
 * @since 0.1.0
 * @category Navigation
 */
export class NavigationUnsupported
  extends /*#__PURE__*/ Schema.TaggedError<NavigationUnsupported>()("NavigationUnsupported", {})
{
  override get message() {
    return "This browser has no Navigation API."
  }
}

/** The document has no current history entry, or the entry no URL: the Navigation
 * API leaves them null only for a document that is not fully active, where no router
 * runs. Reading one there is a defect. */
export class NoCurrentEntry
  extends /*#__PURE__*/ Schema.TaggedError<NoCurrentEntry>()("NoCurrentEntry", {
    missing: /*#__PURE__*/ Schema.Literals(["entry", "URL"]),
  })
{
  override get message() {
    return `The document's current history entry has no ${this.missing}`
  }
}

/** How the browser's history commits its navigations, as `layerBrowser` chose.
 *
 * @since 0.1.0
 * @category Navigation
 */
export class BrowserNavigation
  extends /*#__PURE__*/ Context.Service<
    BrowserNavigation,
    {
      readonly mode: CommitMode
    }
  >()("adeptus/BrowserNavigation") {}

/** The page's own window, where there is one: none on a server. */
export const windowHere = (): Option.Option<Window> => Option.fromNullishOr<Window>(globalThis.window)

/** Whether the browser of a window (the page's own by default) commits navigations
 * natively, with `NavigationPrecommitController`.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const hasNativePrecommit = (of?: Window): boolean =>
  Option.exists(Option.orElse(Option.fromNullishOr(of), windowHere), (own) => "NavigationPrecommitController" in own)

/** The history of a window's document, where the browser has the Navigation API and
 * the document an entry in it. */
export const historyOf = (own: Window): Option.Option<typeof globalThis.navigation> =>
  Option.filter(Option.fromNullishOr(own.navigation), (navigation) => navigation.currentEntry !== null)
