import type { ProductSummary } from "../domain/data"
import { formatPrice, type El } from "../views/shared"

export function productTile(el: El, item: ProductSummary) {
  return el(
    "a",
    {
      class: "sy-object",
      href: "/products/" + encodeURIComponent(item.slug),
      draggable: false,
      "data-product": item.slug,
    },
    el(
      "span",
      { class: "sy-photo" },
      el("img", { src: item.image, alt: "", draggable: false, decoding: "async", "data-router-flight": "product-art" }),
    ),
    el(
      "span",
      { class: "sy-caption" },
      el("span", {}, item.name),
      el("span", { class: "sy-price" }, formatPrice.format(item.price)),
    ),
  )
}
