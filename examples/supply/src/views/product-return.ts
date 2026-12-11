import { Effect, Option } from "effect"
import { Page } from "effect-router/web"
import type { ViewTools } from "effect-router/web"

/** The catalogs a product is opened from. */
const catalogPath = /^\/(?:$|(?:collections|categories)\/|(?:stickers|search)$)/

/** The catalog the reader came from, when the entry before this one is one. */
const catalogBefore = (tools: ViewTools) => Option.filter(tools.urlAt(-1), (url) => catalogPath.test(url.pathname))

/**
 * A link that closes the product: back to the catalog the reader came from, with its
 * camera and its scroll, or to the home when they came from elsewhere. Each link that
 * closes is its own: the scene's behind the sheet, and the sheet's.
 */
export const closesProduct = Page.ref<HTMLAnchorElement>()((link, tools, signal) =>
  Effect.sync(() => {
    // Told now and with each product drawn: the entry before it may be another.
    tools.onPage(() =>
      link.setAttribute("href", Option.match(catalogBefore(tools), { onNone: () => "/", onSome: (url) => url.href })),
    )
    link.addEventListener(
      "click",
      (event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey
        )
          return
        event.preventDefault()
        Option.match(catalogBefore(tools), {
          onSome: () => tools.back(),
          onNone: () => tools.navigate("/", { history: "replace" }),
        })
      },
      { signal },
    )
  }),
)
