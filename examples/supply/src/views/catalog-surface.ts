import type { Catalog, ProductSummary } from "../domain/data"
import type { ArtPosition, Camera } from "../services/floor-memory"
import { formatPrice, type El } from "./shared"

export const wrap = (n: number, size: number) => n - Math.round(n / size) * size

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

export function floorWorld(
  el: El,
  data: Catalog,
  title: string,
  total: string,
  section: string | undefined,
  includeCollections: boolean,
) {
  const products = data.products.flatMap((item, index) => {
    const tile = productTile(el, item)
    if (!includeCollections || index < 5 || (index - 5) % 2 !== 0) return [tile]
    const collection = data.collections[(index - 5) / 2]
    if (!collection) return [tile]
    const href = collection.slug === "stickers" ? "/stickers" : "/collections/" + encodeURIComponent(collection.slug)
    return [
      tile,
      el(
        "a",
        { class: "sy-collection-card", href },
        el("small", {}, "Collection"),
        el("strong", {}, collection.name, el("span", { "aria-hidden": "true" }, " ↗")),
        el("span", {}, collection.count + " objects"),
      ),
    ]
  })
  return el(
    "div",
    { class: "sy-world" },
    el(
      "div",
      { class: "sy-sheet" },
      el(
        "div",
        { class: "sy-floor-title" },
        el(
          "div",
          { class: "sy-location" },
          el("i", { "aria-hidden": "true" }),
          section === "categories" ? "Category" : section ? "Collection" : "Object catalog",
        ),
        el("h1", {}, title, el("span", { "aria-hidden": "true" }, ".")),
        el("p", {}, total),
      ),
      ...products,
    ),
    el("div", { class: "sy-mirror-host", "aria-hidden": "true" }),
  )
}

export interface Artwork extends ArtPosition {
  image: HTMLImageElement
}

export function artworkAt(root: HTMLElement) {
  const viewport = root.getBoundingClientRect()
  const images = new Map<string, Artwork>()
  const center = viewport.left + viewport.width / 2
  const mid = viewport.top + viewport.height / 2
  const distance = (art: Artwork) => Math.hypot(art.left + art.width / 2 - center, art.top + art.height / 2 - mid)
  for (const image of root.querySelectorAll<HTMLImageElement>(".sy-object img")) {
    const box = image.getBoundingClientRect()
    if (!box.width || !box.height || !image.naturalWidth) continue
    const scale = Math.min(box.width / image.naturalWidth, box.height / image.naturalHeight)
    const width = image.naturalWidth * scale
    const height = image.naturalHeight * scale
    const art = {
      image,
      left: box.left + (box.width - width) / 2,
      top: box.top + (box.height - height) / 2,
      width,
      height,
    }
    const slug = image.closest<HTMLElement>("[data-product]")!.dataset.product!
    const previous = images.get(slug)
    if (!previous || distance(art) < distance(previous)) images.set(slug, art)
  }
  return images
}

export function rearrange(root: HTMLElement, previous: Map<string, ArtPosition>, signal: AbortSignal) {
  const viewport = root.getBoundingClientRect()
  const layer = root.ownerDocument.createElement("div")
  layer.className = "sy-mode-motion"
  layer.setAttribute("aria-hidden", "true")
  root.querySelector(".sy-motion-host")!.append(layer)
  const visible = (art: ArtPosition) =>
    art.left < viewport.right &&
    art.top < viewport.bottom &&
    art.left + art.width > viewport.left &&
    art.top + art.height > viewport.top
  const flights: Animation[] = []
  const destinations: HTMLImageElement[] = []
  const finish = () => {
    for (const flight of flights) flight.cancel()
    for (const image of destinations) image.style.removeProperty("visibility")
    layer.remove()
    signal.removeEventListener("abort", finish)
  }
  for (const [slug, to] of artworkAt(root)) {
    const from = previous.get(slug)
    if (!from || (!visible(from) && !visible(to))) continue
    const ghost = to.image.cloneNode() as HTMLImageElement
    ghost.removeAttribute("data-router-flight")
    ghost.style.cssText = `left:${to.left - viewport.left}px;top:${to.top - viewport.top}px;width:${to.width}px;height:${to.height}px`
    layer.append(ghost)
    to.image.style.visibility = "hidden"
    destinations.push(to.image)
    flights.push(
      ghost.animate(
        [
          { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})` },
          { transform: "none" },
        ],
        { duration: 900, easing: "cubic-bezier(.15,.77,.22,1)", fill: "both" },
      ),
    )
  }
  signal.addEventListener("abort", finish, { once: true })
  void Promise.allSettled(flights.map((flight) => flight.finished)).then(() => {
    if (layer.isConnected) finish()
  })
  return finish
}

export function floorPainter(
  floor: HTMLElement,
  world: HTMLElement,
  sheet: HTMLElement,
  mirrorHost: HTMLElement,
  signal: AbortSignal,
) {
  const mirrors = new Map<string, HTMLElement>()
  // Mirror only sheets that intersect the lens. A one-object filtered sheet
  // can repeat many times vertically; the full catalog usually needs one copy.
  function tileViewport(x: number, y: number, width: number, height: number) {
    const needed = new Set<string>()
    const firstCol = Math.floor(-x / width)
    const firstRow = Math.floor(-y / height)
    const lastCol = Math.ceil((floor.clientWidth - x) / width)
    const lastRow = Math.ceil((floor.clientHeight - y) / height)
    for (let row = firstRow; row < lastRow; row++) {
      for (let col = firstCol; col < lastCol; col++) {
        if (!row && !col) continue
        const position = col + "," + row
        needed.add(position)
        if (mirrors.has(position)) continue
        const mirror = sheet.cloneNode(true) as HTMLElement
        mirror.classList.add("sy-mirror")
        mirror.setAttribute("aria-hidden", "true")
        mirror.style.left = col * 100 + "%"
        mirror.style.top = row * 100 + "%"
        for (const link of mirror.querySelectorAll("a")) link.tabIndex = -1
        mirrorHost.append(mirror)
        mirrors.set(position, mirror)
      }
    }
    for (const [position, mirror] of mirrors) {
      if (!needed.has(position)) {
        mirror.remove()
        mirrors.delete(position)
      }
    }
  }
  signal.addEventListener(
    "abort",
    () => {
      for (const mirror of mirrors.values()) mirror.remove()
    },
    { once: true },
  )
  return (camera: Camera, wrapCamera = true) => {
    if (!sheet.offsetWidth || !sheet.offsetHeight) return
    // Keep the live tile nearest the lens; adjacent copies fill its exposed edges.
    const width = sheet.offsetWidth * camera.zoom
    const height = sheet.offsetHeight * camera.zoom
    const x = wrapCamera ? wrap(camera.x, width) : camera.x
    const y = wrapCamera ? wrap(camera.y, height) : camera.y
    tileViewport(x, y, width, height)
    world.style.transform = `translate3d(${x}px,${y}px,0) scale(${camera.zoom})`
    floor.style.backgroundPosition = `${x}px ${y}px`
    floor.style.backgroundSize = `${24 * camera.zoom}px ${24 * camera.zoom}px`
  }
}
