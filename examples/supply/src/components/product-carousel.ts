import { Effect, Match, MutableRef } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"
import type { Catalog } from "../domain/data"

type Item = Catalog["products"][number]

const route = (item: Item) => {
  const path = "/products/" + encodeURIComponent(item.slug)
  return item.slug === "digital-gift-card" ? path + "?" + new URLSearchParams({ Value: "$" + item.price }) : path
}

const productAt = (products: readonly Item[], href: string) => {
  const path = new URL(href, "http://supply.invalid").pathname
  return products.findIndex((product) => "/products/" + encodeURIComponent(product.slug) === path)
}

// The rail scrolls its link into view when it becomes the one pointed at: the product being
// opened, or the one shown once nothing is. Read on the link itself, where the ref is drawn.
const revealRef = Page.ref<HTMLAnchorElement, { readonly animate: boolean }>()((link, { animate }, tools, signal) =>
  Effect.sync(() => {
    const window = tools.document.defaultView
    if (!window) return
    const frame = window.requestAnimationFrame(() => {
      const track = link.closest("ul")
      if (signal.aborted || !track) return
      const viewport = track.getBoundingClientRect()
      const item = link.getBoundingClientRect()
      const offset = item.left < viewport.left ? item.left - viewport.left : Math.max(0, item.right - viewport.right)
      if (offset)
        track.scrollBy({
          left: offset,
          behavior: animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant",
        })
    })
    signal.addEventListener("abort", () => window.cancelAnimationFrame(frame), { once: true })
  }),
)

/** Arrow keys, Home and End move between the rail's links. */
function moveCarouselFocus(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (!(event.currentTarget instanceof HTMLElement)) return
  const links = Array.from(event.currentTarget.children, (item) => item.firstElementChild).filter(
    (link): link is HTMLAnchorElement => link instanceof HTMLAnchorElement,
  )
  const index = links.findIndex((link) => link === event.target)
  if (index < 0) return
  const target = Match.value(event.key).pipe(
    Match.when("ArrowLeft", () => (index + links.length - 1) % links.length),
    Match.when("ArrowRight", () => (index + 1) % links.length),
    Match.when("Home", () => 0),
    Match.when("End", () => links.length - 1),
    Match.orElse(() => -1),
  )
  if (target < 0) return
  event.preventDefault()
  links[target]?.focus()
}

/**
 * Every product under the sheet: the one shown is current, the one being opened pulses, and
 * the arrows step from whichever the rail points at, so quick presses walk on from the last.
 */
const Carousel = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ page: status.page, navigation: status.navigation }),
    state: () => ({ first: MutableRef.make<string | undefined>(undefined) }),
  },
  (props: { readonly catalog: Catalog }, _services, ui, { page, navigation }) => {
    const { el } = ui
    const products = props.catalog.products
    const active = productAt(products, page.href)
    const pending = Match.valueTags(navigation, {
      Idle: () => -1,
      // Another variant of the product shown is not another product being opened.
      Pending: ({ href }) => {
        const opening = productAt(products, href)
        return opening === active ? -1 : opening
      },
    })
    const pointed = pending >= 0 ? pending : Math.max(0, active)
    const previous = products[(pointed + products.length - 1) % products.length]!
    const next = products[(pointed + 1) % products.length]!
    // The first product shown is in place at once; every later one glides there.
    const { first } = ui.state.value
    const opened = MutableRef.get(first) ?? page.href
    MutableRef.set(first, opened)
    const animate = pending >= 0 || page.href !== opened
    return el(
      "nav",
      { class: "sy-product-carousel", "data-product-carousel": "", "aria-label": "All products" },
      el(
        "a",
        {
          class: "sy-carousel-step",
          href: route(previous),
          "data-router-history": "replace",
          "data-previous-product-link": "",
          "aria-label": "Previous product: " + previous.name,
        },
        "←",
      ),
      el(
        "ul",
        {
          class: "sy-carousel-track",
          on: { keydown: moveCarouselFocus },
        },
        ...products.map((product, index) =>
          el(
            "li",
            { key: product.slug },
            el(
              "a",
              {
                href: route(product),
                "data-router-history": "replace",
                "data-carousel-product": product.slug,
                "aria-current": index === active ? "page" : undefined,
                "aria-busy": index === pending ? "true" : undefined,
                title: product.name,
                "aria-label": product.name,
                ref: index === pointed ? revealRef({ animate }) : undefined,
              },
              el("img", {
                src: product.image,
                alt: "",
                draggable: false,
                decoding: "async",
                loading: "lazy",
                width: 60,
                height: 50,
              }),
            ),
          ),
        ),
      ),
      el(
        "a",
        {
          class: "sy-carousel-step",
          href: route(next),
          "data-router-history": "replace",
          "data-next-product-link": "",
          "aria-label": "Next product: " + next.name,
        },
        "→",
      ),
    )
  },
)

export const productCarousel = (catalog: Catalog, ui: Page.TemplateUI) =>
  catalog.products.length ? Carousel(ui, { catalog }) : ui.fragment()
