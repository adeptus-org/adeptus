import { Effect, Option } from "effect"
import { Page } from "effect-router/web"
import type { Product } from "../domain/data"
import { GalleryArtwork } from "../services"
import type { GalleryImage } from "../services"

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

const lightboxRef = Page.ref<HTMLDialogElement>()((dialog, _tools, signal) =>
  Effect.sync(() => {
    signal.addEventListener(
      "abort",
      () => {
        if (dialog.open) dialog.close()
      },
      { once: true },
    )
  }),
)

const swipeRef = Page.ref<HTMLButtonElement, { readonly slug: string }>()(
  Effect.fnUntraced(function* (plate, _capture, tools, signal) {
    let startX = 0
    let startY = 0
    let swiped = false
    plate.addEventListener(
      "pointerdown",
      (e) => {
        startX = e.clientX
        startY = e.clientY
        swiped = false
      },
      { signal },
    )
    plate.addEventListener(
      "pointerup",
      (e) => {
        const distance = e.clientX - startX
        swiped = Math.abs(distance) > 45 && Math.abs(distance) > Math.abs(e.clientY - startY)
        if (!swiped) return
        const step = distance < 0 ? 1 : -1
        plate.closest(".sy-gallery")?.querySelector<HTMLButtonElement>(`[data-gallery-step="${step}"]`)?.click()
      },
      { signal },
    )
    plate.addEventListener(
      "click",
      () => {
        if (!swiped) plate.closest(".sy-gallery")?.querySelector<HTMLDialogElement>("dialog")?.showModal()
        swiped = false
      },
      { signal },
    )
    void tools
  }),
)

/**
 * Product image gallery and lightbox. Follows the scene's `GalleryArtwork` service so
 * changing views updates both the gallery and the floor backdrop declaratively.
 */
export const ProductGallery = Page.component(
  { uses: { gallery: GalleryArtwork }, follows: ({ gallery }) => ({ shown: gallery.shown }) },
  (props: { readonly product: Product }, { gallery }, { el }, { shown }) => {
    const { product } = props
    const views = galleryViews(product)
    const active = activeIndex(views, product.slug, shown)
    const current = views[active]!
    const select = (index: number) => {
      const next = views[(index + views.length) % views.length]!
      return gallery.show({ slug: product.slug, image: next.image, detail: next.framing === "detail" })
    }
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
            const dialog = (e.currentTarget as HTMLElement).querySelector<HTMLDialogElement>("dialog")
            if (dialog?.open || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return
            e.preventDefault()
            return select(active + (e.key === "ArrowRight" ? 1 : -1))
          },
        },
      },
      el(
        "div",
        { class: "sy-gallery-stage" },
        el(
          "button",
          {
            type: "button",
            class: "sy-plate",
            "data-plate": "",
            "aria-label": `Enlarge ${product.name} image`,
            ref: swipeRef({ slug: product.slug }),
          },
          el("img", { src: current.image, alt: currentAlt, fetchpriority: "high", draggable: "false" }),
        ),
        el(
          "div",
          { class: "sy-gallery-controls" },
          el(
            "button",
            {
              type: "button",
              "aria-label": "Previous view",
              "data-gallery-step": -1,
              on: { click: () => select(active - 1) },
            },
            "←",
          ),
          el(
            "span",
            { "data-gallery-status": "", "aria-live": "polite", "aria-atomic": "true" },
            `${active + 1} / ${views.length}`,
          ),
          el(
            "button",
            {
              type: "button",
              "aria-label": "Next view",
              "data-gallery-step": 1,
              on: { click: () => select(active + 1) },
            },
            "→",
          ),
        ),
      ),
      el(
        "div",
        { class: "sy-gallery-views", "aria-label": "Product views" },
        ...views.map((view, i) =>
          el(
            "button",
            {
              key: `${view.framing}:${view.image}`,
              type: "button",
              "data-view": view.framing,
              "data-image": view.image,
              "aria-pressed": String(i === active),
              "aria-label": `${product.name} · ${view.label}`,
              on: { click: () => select(i) },
            },
            el("span", { class: "sy-angle-thumbnail" }, el("img", { src: view.image, alt: "", loading: "lazy" })),
            el("span", {}, view.label),
          ),
        ),
      ),
      el(
        "dialog",
        {
          class: "sy-lightbox",
          "aria-label": `Enlarged image of ${product.name}`,
          ref: lightboxRef(),
          on: {
            click: (e) => {
              if (e.target === e.currentTarget) (e.currentTarget as HTMLDialogElement).close()
            },
          },
        },
        el(
          "button",
          {
            type: "button",
            autofocus: true,
            class: "sy-round-close",
            "aria-label": "Close image",
            on: { click: (e) => (e.currentTarget as HTMLElement).closest<HTMLDialogElement>("dialog")?.close() },
          },
          "×",
        ),
        el("img", { src: current.image, alt: currentAlt, loading: "lazy" }),
      ),
    )
  },
)
