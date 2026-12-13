import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import type { ViewTools } from "@adeptus/core/web"
import type { Catalog } from "../domain/data"
import { closeOnEscape, type UI } from "../views/shared"

function mountCarousel(node: HTMLElement, tools: ViewTools, signal: AbortSignal) {
  closeOnEscape(node, tools, signal)
  const track = node.querySelector<HTMLElement>(".sy-carousel-track")!
  const links = [...track.querySelectorAll<HTMLAnchorElement>("[data-carousel-product]")]
  const previous = node.querySelector<HTMLAnchorElement>("[data-previous-product-link]")!
  const next = node.querySelector<HTMLAnchorElement>("[data-next-product-link]")!
  const window = node.ownerDocument.defaultView!
  let active: HTMLAnchorElement | undefined
  let pending: HTMLAnchorElement | undefined
  function step(control: HTMLAnchorElement, index: number, label: string) {
    const link = links[(index + links.length) % links.length]!
    control.href = link.href
    control.setAttribute("aria-label", label + " " + link.title)
  }
  function pointAt(selected: HTMLAnchorElement, animate: boolean) {
    const index = links.indexOf(selected)
    step(previous, index - 1, "Previous product:")
    step(next, index + 1, "Next product:")
    window.requestAnimationFrame(() => {
      if (signal.aborted || (pending ?? active) !== selected) return
      const viewport = track.getBoundingClientRect()
      const item = selected.getBoundingClientRect()
      const offset = item.left < viewport.left ? item.left - viewport.left : Math.max(0, item.right - viewport.right)
      if (offset)
        track.scrollBy({
          left: offset,
          behavior: animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant",
        })
    })
  }
  tools.onPage((page) => {
    const path = new URL(page.href, node.ownerDocument.baseURI).pathname
    const selected = links.find((link) => link.pathname === path)
    if (selected === active) return
    active?.removeAttribute("aria-current")
    const animate = !!active
    active = selected
    if (selected) {
      selected.setAttribute("aria-current", "page")
      if (!pending) pointAt(selected, animate)
    }
  })
  for (const link of links) {
    tools.linkState(link.href, (state) => {
      if (state._tag === "Loading") {
        pending = link
        link.setAttribute("aria-busy", "true")
        pointAt(link, true)
      } else {
        link.removeAttribute("aria-busy")
        if (pending !== link) return
        pending = undefined
        if (active) pointAt(active, true)
      }
    })
  }
}

const mountCarouselRef = Page.ref<HTMLElement>()((node, tools, signal) =>
  Effect.sync(() => mountCarousel(node, tools, signal)),
)

function moveCarouselFocus(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const track = event.currentTarget as HTMLElement
  const links = [...track.querySelectorAll<HTMLAnchorElement>("[data-carousel-product]")]
  const index = links.indexOf(event.target as HTMLAnchorElement)
  if (index < 0) return
  let target: number
  switch (event.key) {
    case "ArrowLeft":
      target = (index + links.length - 1) % links.length
      break
    case "ArrowRight":
      target = (index + 1) % links.length
      break
    case "Home":
      target = 0
      break
    case "End":
      target = links.length - 1
      break
    default:
      return
  }
  event.preventDefault()
  links[target]!.focus()
}

export function productCarousel(catalog: Catalog, slug: string | undefined, ui: UI) {
  const { el } = ui
  const products = catalog.products
  if (!products.length) return ui.fragment()
  const index = Math.max(
    0,
    products.findIndex((product) => product.slug === slug),
  )
  const route = (item: Catalog["products"][number]) => {
    const path = "/products/" + encodeURIComponent(item.slug)
    return item.slug === "digital-gift-card" ? path + "?" + new URLSearchParams({ Value: "$" + item.price }) : path
  }
  const previous = products[(index + products.length - 1) % products.length]!
  const next = products[(index + 1) % products.length]!
  return el(
    "nav",
    {
      class: "sy-product-carousel",
      "data-product-carousel": "",
      "aria-label": "All products",
      ref: mountCarouselRef(),
    },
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
      { class: "sy-carousel-track", on: { keydown: moveCarouselFocus } },
      ...products.map((product) =>
        el(
          "li",
          { key: product.slug },
          el(
            "a",
            {
              href: route(product),
              "data-router-history": "replace",
              "data-carousel-product": product.slug,
              "aria-current": product.slug === slug ? "page" : undefined,
              title: product.name,
              "aria-label": product.name,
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
}
