import type { Page } from "@adeptus/core/web"
import type { ProductSummary } from "../domain/data"
import { productHref } from "../links"
import { formatPrice, type El } from "../views/shared"

/** How one drawing of a tile differs from the plain one: a copy of the sheet out of the tab
 * order, its art hidden while a flight lands on it, shown at another image, or featured. */
export interface TileOptions {
  readonly tabindex?: number
  readonly featured?: boolean
  readonly image?: { readonly src: string; readonly detail: boolean }
  readonly hidden?: boolean
  readonly art?: Page.TemplateAttributes<HTMLImageElement>["ref"]
}

export function productTile(el: El, item: ProductSummary, options: TileOptions = {}) {
  return el(
    "a",
    {
      class: "sy-object",
      href: productHref(item.slug),
      draggable: false,
      tabindex: options.tabindex,
      "data-product": item.slug,
      "data-featured": options.featured ? "" : undefined,
    },
    el(
      "span",
      { class: "sy-photo" },
      el("img", {
        src: options.image?.src ?? item.image,
        alt: "",
        draggable: false,
        decoding: "async",
        "data-router-flight": "product-art",
        "data-detail": options.image?.detail ? "" : undefined,
        style: options.hidden ? "visibility:hidden" : undefined,
        ref: options.art,
      }),
    ),
    el(
      "span",
      { class: "sy-caption" },
      el("span", {}, item.name),
      el("span", { class: "sy-price" }, formatPrice.format(item.price)),
    ),
  )
}
