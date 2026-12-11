import { Effect, MutableRef, Option } from "effect"
import { Page } from "effect-router/web"
import type { ViewTools } from "effect-router/web"
import type { Catalog } from "../domain/data"
import { GalleryArtwork } from "../services"
import type { GalleryImage } from "../services"
import { FloorMemory } from "../services/floor-memory"
import type { Camera } from "../services/floor-memory"
import { artworkAt, floorPainter, floorWorld, wrap } from "./catalog-surface"
import type { UI } from "./shared"

type Memory = FloorMemory["Service"]
type Gallery = GalleryArtwork["Service"]

const backdropRef = Page.ref<HTMLDivElement>()(
  Effect.fnUntraced(function* (node, tools, signal) {
    const memory = yield* FloorMemory
    const gallery = yield* GalleryArtwork
    mountProductBackdrop(node, tools, signal, memory, gallery)
  }),
)

export function productBackdrop(data: Catalog, ui: UI, initialSlug?: string) {
  const { el } = ui
  const initial = Option.fromNullishOr(data.products.find((item) => item.slug === initialSlug))
  const total = data.products.length + (data.products.length === 1 ? " object" : " objects")
  return el(
    "div",
    { class: "sy-catalog sy-product-backdrop", inert: true, "aria-hidden": "true", ref: backdropRef() },
    el(
      "div",
      { class: "sy-floor" },
      floorWorld(el, data, "Supply floor", total, undefined, true),
      el(
        "span",
        { class: "sy-camera-focus" },
        ui.option(initial, (first) =>
          el("img", { class: "sy-first-art", src: first.image, alt: "", fetchpriority: "high" }),
        ),
      ),
    ),
  )
}

/** Shows on the floor the image the gallery of the product it is centered on shows. */
function showArtwork(backdrop: HTMLElement, { slug, image, detail }: GalleryImage) {
  if (backdrop.dataset.cameraProduct !== slug) return
  for (const tile of backdrop.querySelectorAll<HTMLElement>("[data-product]")) {
    if (tile.dataset.product !== slug) continue
    const img = tile.querySelector<HTMLImageElement>(".sy-photo img")!
    img.dataset.overview ??= img.getAttribute("src")!
    img.setAttribute("src", image)
    img.toggleAttribute("data-detail", detail)
  }
}

function mountProductBackdrop(
  root: HTMLElement,
  tools: ViewTools,
  signal: AbortSignal,
  memory: Memory,
  gallery: Gallery,
) {
  // What the sheet's gallery shows, the floor behind it shows: said through the scene's
  // level, not looked up in the document.
  tools.follow(
    gallery.shown,
    Option.match({ onNone: () => undefined, onSome: (artwork) => showArtwork(root, artwork) }),
  )
  const win = tools.document.defaultView!
  const floor = root.querySelector<HTMLElement>(".sy-floor")!
  const anchor = floor.querySelector<HTMLElement>(".sy-camera-focus")!
  const world = floor.querySelector<HTMLElement>(".sy-world")!
  const sheet = world.querySelector<HTMLElement>(".sy-sheet")!
  const draw = floorPainter(floor, world, sheet, world.querySelector(".sy-mirror-host")!, signal)
  const camera: Camera = { x: 0, y: 0, zoom: 1 }
  const motion = win.matchMedia("(prefers-reduced-motion: reduce)")
  let frame = 0
  let selected: HTMLElement | undefined
  let positioned = false
  let dimensions = ""

  function stop() {
    win.cancelAnimationFrame(frame)
    delete root.dataset.cameraMoving
  }

  function focus(animate: boolean) {
    if (!selected || !floor.clientWidth || !sheet.offsetHeight) return
    stop()
    dimensions = [floor.clientWidth, floor.clientHeight, sheet.offsetWidth, sheet.offsetHeight].join(",")
    const target = anchor.getBoundingClientRect()
    // The same tile can appear on either side of the wrapping floor: the catalog left
    // where the one picked was on screen, so the scene continues from the visible copy.
    const picked = Option.getOrUndefined(MutableRef.get(memory.picked))
    const origin = !positioned && picked?.slug === selected.dataset.product ? picked : undefined
    MutableRef.set(memory.picked, Option.none())
    if (origin) camera.zoom = origin.zoom
    root.style.setProperty("--sy-camera-zoom", String(camera.zoom))
    draw(camera)
    const photo = selected.querySelector(".sy-photo")!
    const width = sheet.offsetWidth * camera.zoom
    const height = sheet.offsetHeight * camera.zoom
    function offsetTo(x: number, y: number) {
      const art = photo.getBoundingClientRect()
      return {
        x: wrap(x - art.left - art.width / 2, width),
        y: wrap(y - art.top - art.height / 2, height),
      }
    }
    if (origin) {
      const shift = offsetTo(origin.x, origin.y)
      camera.x += shift.x
      camera.y += shift.y
      draw(camera)
    }
    // Travel to the nearest periodic copy of this product from the current frame.
    const fromX = camera.x
    const fromY = camera.y
    const { x: dx, y: dy } = offsetTo(target.left, target.top)
    const travel = animate && (positioned || !!origin) && !motion.matches && Math.hypot(dx, dy) > 1
    positioned = true
    function paint(progress: number) {
      camera.x = fromX + dx * progress
      camera.y = fromY + dy * progress
      draw(camera)
    }
    root.dataset.cameraReady = ""
    if (!travel) {
      paint(1)
      return
    }
    root.dataset.cameraMoving = ""
    const start = win.performance.now()
    function tick(now: number) {
      const progress = Math.min(1, (now - start) / 740)
      paint(1 - (1 - progress) ** 3)
      if (progress < 1) frame = win.requestAnimationFrame(tick)
      else delete root.dataset.cameraMoving
    }
    frame = win.requestAnimationFrame(tick)
  }

  tools.onPage((page) => {
    const path = new URL(page.href, tools.url).pathname.replace(/\/$/, "")
    const tile = Array.from(sheet.querySelectorAll<HTMLElement>("[data-product]")).find(
      (node) => node.getAttribute("href") === path,
    )
    if (tile === selected) return
    for (const img of root.querySelectorAll<HTMLImageElement>("img[data-overview]")) {
      img.setAttribute("src", img.dataset.overview!)
      delete img.dataset.overview
      img.removeAttribute("data-detail")
    }
    stop()
    for (const existing of world.querySelectorAll<HTMLElement>("[data-featured]"))
      existing.removeAttribute("data-featured")
    if (tile)
      for (const copy of world.querySelectorAll<HTMLElement>("[data-product]")) {
        if (copy.dataset.product === tile.dataset.product) copy.setAttribute("data-featured", "")
      }
    selected = tile
    if (!tile) {
      delete root.dataset.cameraProduct
      return
    }
    root.dataset.cameraProduct = tile.dataset.product!
    focus(true)
  })
  // The product closes onto the home: where its object is now is where it flies back from,
  // whatever closed it (its link, Back, Escape).
  tools.beforePage((next) => {
    if (next.routeId !== "home" || !selected) return
    const slug = selected.dataset.product!
    const art = artworkAt(root).get(slug)
    if (art) MutableRef.set(memory.closing, Option.some({ slug, zoom: camera.zoom, art }))
  })
  // Measured again whenever the floor or its sheet changes size. The first measurement
  // also covers adoption of server-rendered product pages.
  const observer = new ResizeObserver(() => {
    const next = [floor.clientWidth, floor.clientHeight, sheet.offsetWidth, sheet.offsetHeight].join(",")
    if (next !== dimensions) focus(!positioned)
  })
  observer.observe(floor)
  observer.observe(sheet)
  motion.addEventListener(
    "change",
    () => {
      if (motion.matches) focus(false)
    },
    { signal },
  )
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect()
      stop()
    },
    { once: true },
  )
}
