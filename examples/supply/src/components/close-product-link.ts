import { Option } from "effect"
import { Navigator, Page, RouterStatus } from "@adeptus/core/web"

/** The catalogs a product is opened from. */
const catalogPath = /^\/(?:$|(?:collections|categories)\/|(?:stickers|search)$)/

const catalogBefore = (urlAt: (delta: number) => Option.Option<URL>) =>
  Option.filter(urlAt(-1), (url) => catalogPath.test(url.pathname))

/** Closes the product: Back to the catalog the reader came from, or to the home in its place. */
export const closeProduct = (nav: Navigator["Service"]) =>
  Option.match(catalogBefore(nav.urlAt), {
    onSome: () => nav.back,
    onNone: () => nav.go("/", { history: "replace" }),
  })

export interface CloseProductLinkProps {
  readonly class?: string
  readonly tabindex?: number
  readonly "aria-hidden"?: "true"
  readonly "aria-label"?: string
  readonly "data-close-product"?: string
  readonly label?: string
}

/**
 * A link that closes the product: back to the catalog the reader came from, with its
 * camera and its scroll, or to the home when they came from elsewhere.
 */
export const CloseProductLink = Page.component(
  { uses: { nav: Navigator, status: RouterStatus }, follows: ({ status }) => ({ page: status.page }) },
  (props: CloseProductLinkProps, { nav }, { el }) => {
    const previous = catalogBefore(nav.urlAt)
    const href = Option.match(previous, { onNone: () => "/", onSome: (url) => url.href })
    return el(
      "a",
      {
        class: props.class,
        href,
        tabindex: props.tabindex,
        "aria-hidden": props["aria-hidden"],
        "aria-label": props["aria-label"],
        "data-close-product": props["data-close-product"],
        on: {
          click: (event) => {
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
            return closeProduct(nav)
          },
        },
      },
      props.label ?? "",
    )
  },
)
