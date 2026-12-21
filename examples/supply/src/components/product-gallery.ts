import { MutableRef, Option } from "effect"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Dialog } from "@adeptus/ui/dialog"
import type { Product } from "../domain/data"
import { GalleryArtwork } from "../services"
import type { GalleryImage } from "../services"
import { controls } from "../views/shared"

interface GalleryView {
  readonly image: string
  readonly label: string
  readonly framing: "overview" | "detail"
}

function galleryViews(product: Product): readonly GalleryView[] {
  return [
    ...product.images.map((image, index) => ({
      image,
      label: index === 0 ? "Overview" : `Angle ${index + 1}`,
      framing: "overview" as const,
    })),
    { image: product.image, label: "Detail", framing: "detail" as const },
  ]
}

function activeIndex(views: readonly GalleryView[], slug: string, shown: Option.Option<GalleryImage>): number {
  if (Option.isNone(shown) || shown.value.slug !== slug) return 0
  const { image, detail } = shown.value
  const index = views.findIndex((v) => v.image === image && (v.framing === "detail") === detail)
  return index >= 0 ? index : 0
}

/** Where a press on the plate started: a long enough sideways drag is a swipe to another view. */
interface Swipe {
  readonly x: number
  readonly y: number
  readonly swiped: boolean
}

/**
 * Product image gallery and lightbox. Follows the scene's `GalleryArtwork` service so
 * changing views updates both the gallery and the floor backdrop declaratively.
 */
export const ProductGallery = Page.component(
  {
    uses: { gallery: GalleryArtwork },
    follows: ({ gallery }) => ({ shown: gallery.shown }),
    state: () => ({
      open: false,
      lightbox: Dialog.local({ id: "gallery-lightbox" }),
      previous: Button.local({ id: "gallery-previous" }),
      next: Button.local({ id: "gallery-next" }),
      views: controls((id) => Button.local({ id })),
      swipe: MutableRef.make<Swipe>({ x: 0, y: 0, swiped: false }),
    }),
  },
  (props: { readonly product: Product }, { gallery }, ui, { shown }) => {
    const { el } = ui
    const { open, lightbox, previous, next, views: viewButton, swipe } = ui.state.value
    const { product } = props
    const views = galleryViews(product)
    const active = activeIndex(views, product.slug, shown)
    // `activeIndex` is always an index of `views`, which holds at least the detail view.
    const current = views[active]!
    const select = (index: number) => {
      // The index wraps into `views`, which is never empty.
      const next = views[(index + views.length) % views.length]!
      return gallery.show({ slug: product.slug, image: next.image, detail: next.framing === "detail" })
    }
    const setOpen = (value: boolean) => ui.state.update((s) => ({ ...s, open: value }))
    const currentAlt = active === 0 ? product.name : `${product.name} · ${current.label}`
    return el(
      "section",
      {
        class: "sy-gallery",
        "aria-label": `${product.name} images`,
        "data-gallery-product": product.slug,
        "data-framing": current.framing,
        on: {
          keydown: (e) => {
            if (open || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return
            e.preventDefault()
            return select(active + (e.key === "ArrowRight" ? 1 : -1))
          },
        },
      },
      lightbox.render({ open, onOpenChange: setOpen }, () =>
        ui.fragment(
          el(
            "div",
            { class: "sy-gallery-stage" },
            Dialog.Trigger(
              ui,
              lightbox,
              {
                attrs: {
                  class: "sy-plate",
                  "data-plate": "",
                  "aria-label": `Enlarge ${product.name} image`,
                  on: {
                    pointerdown: (e) => {
                      MutableRef.set(swipe, { x: e.clientX, y: e.clientY, swiped: false })
                    },
                    pointerup: (e) => {
                      const start = MutableRef.get(swipe)
                      const distance = e.clientX - start.x
                      const swiped = Math.abs(distance) > 45 && Math.abs(distance) > Math.abs(e.clientY - start.y)
                      MutableRef.set(swipe, { ...start, swiped })
                      if (swiped) return select(active + (distance < 0 ? 1 : -1))
                    },
                    // A swipe is not a press: it changes the view and leaves the lightbox closed.
                    click: (e) => {
                      if (MutableRef.get(swipe).swiped) e.preventDefault()
                      MutableRef.set(swipe, { x: 0, y: 0, swiped: false })
                    },
                  },
                },
              },
              el("img", { src: current.image, alt: currentAlt, fetchpriority: "high", draggable: "false" }),
            ),
            el(
              "div",
              { class: "sy-gallery-controls" },
              previous.render({}, () =>
                Button.Root(
                  ui,
                  previous,
                  {
                    attrs: {
                      "aria-label": "Previous view",
                      "data-gallery-step": -1,
                      on: { click: () => select(active - 1) },
                    },
                  },
                  "←",
                ),
              ),
              el(
                "span",
                { "data-gallery-status": "", "aria-live": "polite", "aria-atomic": "true" },
                `${active + 1} / ${views.length}`,
              ),
              next.render({}, () =>
                Button.Root(
                  ui,
                  next,
                  {
                    attrs: {
                      "aria-label": "Next view",
                      "data-gallery-step": 1,
                      on: { click: () => select(active + 1) },
                    },
                  },
                  "→",
                ),
              ),
            ),
          ),
          el(
            "div",
            { class: "sy-gallery-views", "aria-label": "Product views" },
            ...views.map((view, i) => {
              const button = viewButton(`gallery-view-${i}`)
              return button.render({}, () =>
                Button.Root(
                  ui,
                  button,
                  {
                    attrs: {
                      key: `${view.framing}:${view.image}`,
                      "data-view": view.framing,
                      "data-image": view.image,
                      "aria-pressed": String(i === active),
                      "aria-label": `${product.name} · ${view.label}`,
                      on: { click: () => select(i) },
                    },
                  },
                  el("span", { class: "sy-angle-thumbnail" }, el("img", { src: view.image, alt: "", loading: "lazy" })),
                  el("span", {}, view.label),
                ),
              )
            }),
          ),
          Dialog.Backdrop(ui, lightbox, { attrs: { class: "sy-lightbox-backdrop" } }),
          Dialog.Content(
            ui,
            lightbox,
            { attrs: { class: "sy-lightbox", "aria-label": `Enlarged image of ${product.name}` } },
            Dialog.Close(
              ui,
              lightbox,
              { attrs: { autofocus: true, class: "sy-round-close", "aria-label": "Close image" } },
              "×",
            ),
            el("img", { src: current.image, alt: currentAlt, loading: "lazy" }),
          ),
        ),
      ),
    )
  },
)
