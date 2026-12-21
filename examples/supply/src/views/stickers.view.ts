import { Navigator, Page } from "@adeptus/core/web"
import { Dialog } from "@adeptus/ui/dialog"
import { productTile } from "../components/product-tile"
import type { Catalog, ProductSummary } from "../domain/data"
import { CatalogFloor } from "./catalog.view"

/** The sticker folder over the catalog: open while its page is shown. Escape or a press
 * outside it closes it to the catalog. */
const StickerDialog = Page.component(
  { uses: { nav: Navigator }, state: () => ({ folder: Dialog.local({ id: "sticker-folder" }) }) },
  (props: { readonly decals: readonly ProductSummary[] }, { nav }, ui) => {
    const { el } = ui
    const { folder } = ui.state.value
    return folder.render({ open: true, onOpenChange: (open) => (open ? undefined : nav.go("/")) }, () =>
      el(
        "div",
        { class: "sy-sticker-dialog" },
        Dialog.Backdrop(ui, folder, { attrs: { class: "sy-sticker-backdrop" } }),
        Dialog.Content(
          ui,
          folder,
          { attrs: { class: "sy-sticker-folder" } },
          el(
            "header",
            { class: "sy-folder-head" },
            el("div", {}, el("p", {}, "Collection"), Dialog.Title(ui, folder, { as: "h1" }, "Stickers")),
            el("a", { href: "/", class: "sy-folder-close", "aria-label": "Close stickers" }, "Close ×"),
          ),
          el("div", { class: "sy-folder-tray" }, ...props.decals.map((product) => productTile(el, product))),
        ),
      ),
    )
  },
)

export const stickerPage = (page: { readonly data: Catalog; readonly url: URL }, ui: Page.TemplateUI) => {
  const { el } = ui
  const decals = page.data.products.filter((product) => product.collection === "stickers")
  return el(
    "div",
    { class: "sy-sticker-scene" },
    el(
      "div",
      { inert: true, "aria-hidden": "true" },
      CatalogFloor(ui, { data: page.data, url: new URL("/", page.url), interactive: false }),
    ),
    el("a", { class: "sy-sticker-scrim", href: "/", "aria-label": "Close stickers", tabindex: -1 }),
    StickerDialog(ui, { decals }),
  )
}
