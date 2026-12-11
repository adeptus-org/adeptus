import { Effect } from "effect"
import { Page } from "effect-router/web"
import type { Catalog } from "../domain/data"
import { stickers } from "../routes"
import { CatalogLayout } from "../services"
import { productTile } from "../components/product-tile"
import { catalogView } from "./catalog.view"

type Layout = CatalogLayout["Service"]

const stickerDialogRef = Page.ref<HTMLDialogElement>()((dialog, tools, signal) =>
  Effect.sync(() => {
    const frame = requestAnimationFrame(() => {
      if (!dialog.isConnected || signal.aborted) return
      dialog.close()
      dialog.showModal()
    })
    signal.addEventListener(
      "abort",
      () => {
        cancelAnimationFrame(frame)
        if (dialog.open) dialog.close()
      },
      { once: true },
    )
    dialog.addEventListener(
      "cancel",
      (event) => {
        event.preventDefault()
        tools.navigate("/")
      },
      { signal },
    )
    dialog.addEventListener(
      "click",
      (event) => {
        if (event.target !== dialog) return
        const bounds = dialog.getBoundingClientRect()
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        ) {
          tools.navigate("/")
        }
      },
      { signal },
    )
  }),
)

const StickerFloor = Page.component(
  { uses: { layout: CatalogLayout } },
  (props: { readonly data: Catalog; readonly url: URL }, { layout }, ui) =>
    stickerView(props.data, props.url, ui, layout),
)

export const stickerPage = Page.template(stickers, (page, ui) => StickerFloor(ui, { data: page.data, url: page.url }))

export function stickerView(data: Catalog, url: URL, ui: Page.TemplateUI, layout: Layout) {
  const { el } = ui
  const decals = data.products.filter((product) => product.collection === "stickers")
  return el(
    "div",
    { class: "sy-sticker-scene" },
    el("div", { inert: true, "aria-hidden": "true" }, catalogView(data, new URL("/", url), ui, layout)),
    el("a", { class: "sy-sticker-scrim", href: "/", "aria-label": "Close stickers", tabindex: -1 }),
    el(
      "dialog",
      { open: true, class: "sy-sticker-folder", "aria-labelledby": "stickers-heading", ref: stickerDialogRef() },
      el(
        "header",
        { class: "sy-folder-head" },
        el("div", {}, el("p", {}, "Collection"), el("h1", { id: "stickers-heading" }, "Stickers")),
        el("a", { href: "/", class: "sy-folder-close", "aria-label": "Close stickers" }, "Close ×"),
      ),
      el("div", { class: "sy-folder-tray" }, ...decals.map((product) => productTile(el, product))),
    ),
  )
}
