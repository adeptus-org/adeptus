import { Effect, MutableRef, Option, SubscriptionRef } from "effect"
import { Page } from "effect-router/web"
import type { ViewTools } from "effect-router/web"
import type { Catalog, Facet, ProductSummary } from "../domain/data"
import { CatalogLayout, GalleryArtwork } from "../services"
import type { CatalogMode as Mode, GalleryImage } from "../services"
import { FloorMemory } from "../services/floor-memory"
import type { ArtPosition, Camera } from "../services/floor-memory"

type El = Page.TemplateUI["el"]
type UI = Page.TemplateUI
type Layout = CatalogLayout["Service"]
type Memory = FloorMemory["Service"]
type Gallery = GalleryArtwork["Service"]

const lower = "filter.v.price.gte"
const upper = "filter.v.price.lte"
const money = (value: number) => "$" + value.toLocaleString("en-US")

function productTile(el: El, item: ProductSummary) {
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
      el("span", { class: "sy-price" }, money(item.price)),
    ),
  )
}

function filters(ui: UI, data: Catalog, url: URL, title: string) {
  const { el } = ui
  const min = Number(url.searchParams.get(lower) ?? 0)
  const max = Number(url.searchParams.get(upper) ?? data.maxPrice)
  const priceSearch = new URLSearchParams()
  if (min > 0) priceSearch.set(lower, String(min))
  if (max < data.maxPrice) priceSearch.set(upper, String(max))
  const query = priceSearch.size ? "?" + priceSearch.toString() : ""
  function filterLink(path: string, name: string, count?: number) {
    return el(
      "a",
      { href: path + query, "aria-current": path === url.pathname ? "page" : undefined },
      el("span", {}, name),
      ui.option(Option.fromNullishOr(count), (shown) => el("small", {}, shown)),
    )
  }
  function facetLinks(facets: readonly Facet[], prefix: string) {
    return facets.map((facet) => filterLink(prefix + encodeURIComponent(facet.slug), facet.name, facet.count))
  }
  function priceInput(name: string, label: string, value: number) {
    return el(
      "label",
      { class: "sy-range" },
      el("span", {}, label, el("output", {}, money(value))),
      el("input", {
        type: "range",
        name,
        min: 0,
        max: data.maxPrice,
        step: 1,
        value,
        "aria-label": label + " price in USD",
      }),
    )
  }
  return el(
    "details",
    { class: "sy-filters" },
    el(
      "summary",
      {},
      el("i", { class: "sy-filter-icon", "aria-hidden": "true" }),
      el("span", {}, title),
      el("span", { class: "sy-chevron", "aria-hidden": "true" }),
    ),
    el(
      "div",
      { class: "sy-filter-menu" },
      el(
        "nav",
        { "aria-label": "Filter catalog" },
        filterLink("/", "All objects"),
        el("h3", {}, "Collections"),
        ...facetLinks(
          data.collections.filter((f) => f.slug !== "stickers"),
          "/collections/",
        ),
        ui.when(
          data.collections.some((f) => f.slug === "stickers"),
          () => filterLink("/stickers", "Stickers"),
        ),
        el("h3", {}, "Categories"),
        ...facetLinks(data.categories, "/categories/"),
      ),
      el(
        "form",
        { action: url.pathname, method: "get", class: "sy-prices" },
        el("h3", {}, "Price range"),
        priceInput(lower, "Minimum", min),
        priceInput(upper, "Maximum", max),
        el("button", { type: "submit" }, "Apply prices"),
      ),
    ),
  )
}

// Projected inventory and its HTTP confirmation usually describe identical objects.
// Retain controls and pointer bindings across those two native template updates.
const catalogRef = Page.ref<HTMLElement, { readonly href: string; readonly signature: string }>()(
  Effect.fnUntraced(function* (node, { href }, tools, signal) {
    const layout = yield* CatalogLayout
    const memory = yield* FloorMemory
    mountCatalog(node, tools, signal, href, layout, memory)
  }),
)

function floorWorld(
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

/** The two buttons that choose every catalog's layout. They follow it: whichever
 * catalog's are pressed, each catalog's buttons are drawn again, and nothing else of it. */
const ModeButtons = Page.component(
  { uses: { layout: CatalogLayout }, follows: ({ layout }) => ({ mode: layout.mode }) },
  (_props: {}, { layout }, { el }, { mode }) =>
    el(
      "div",
      { class: "sy-modes", role: "group", "aria-label": "Catalog view" },
      ...(["surface", "rows"] as const).map((choice) =>
        el(
          "button",
          {
            type: "button",
            "data-mode-button": choice,
            "aria-pressed": String(choice === mode),
            on: { click: () => layout.choose(choice) },
          },
          el("i", { class: "sy-mode-icon sy-icon-" + choice, "aria-hidden": "true" }),
          choice === "surface" ? "Surface" : "Rows",
        ),
      ),
    ),
)

export function catalogView(data: Catalog, url: URL, ui: Page.TemplateUI, layout: Layout) {
  const { el } = ui
  // What the level holds now: a server draws the surface, a browser what the shopper left.
  const shown = SubscriptionRef.getUnsafe(layout.mode)
  const [section, slug] = url.pathname.split("/").filter(Boolean)
  const facet = (section === "categories" ? data.categories : data.collections).find((f) => f.slug === slug)
  const title = section === "stickers" ? "Stickers" : (facet?.name ?? "Supply floor")
  const count = data.products.length
  const total = count + (count === 1 ? " object" : " objects")
  const groups = data.collections
    .map((f) => ({ ...f, items: data.products.filter((item) => item.collection === f.slug) }))
    .filter((f) => f.items.length > 0)
  const families = new Set(groups.map((g) => g.slug))
  const rest = data.products.filter((item) => !families.has(item.collection))
  if (rest.length) groups.push({ slug: "other", name: "Other objects", count: rest.length, items: rest })
  return el(
    "section",
    {
      class: "sy-catalog",
      "data-mode": shown,
      "data-catalog-theme": slug ?? section ?? "all",
      ref: catalogRef({ href: url.pathname + url.search, signature: JSON.stringify(data.products) }),
    },
    el(
      "div",
      { class: "sy-toolbar" },
      filters(ui, data, url, facet || section === "stickers" ? title : "All objects"),
      ModeButtons(ui, {}),
    ),
    ui.when(count > 0, () =>
      el(
        "div",
        {
          class: "sy-floor",
          tabindex: 0,
          role: "region",
          "aria-label": title + ". Drag or use arrow keys to explore. Use plus and minus to zoom.",
        },
        floorWorld(el, data, title, total, section, !section && !url.search),
      ),
    ),
    ui.when(count > 0, () =>
      el(
        "div",
        { class: "sy-rows", tabindex: -1, "aria-label": "Catalog rows" },
        el("div", { class: "sy-rows-title" }, el("h1", {}, title), el("span", {}, total)),
        ...groups.map((f) =>
          el(
            "section",
            { class: "sy-row", "aria-label": f.name },
            el(
              "div",
              { class: "sy-shelf-label" },
              el(
                "h2",
                {},
                families.has(f.slug)
                  ? el(
                      "a",
                      { href: f.slug === "stickers" ? "/stickers" : "/collections/" + encodeURIComponent(f.slug) },
                      f.name,
                    )
                  : f.name,
              ),
              el("span", {}, f.items.length),
            ),
            el("div", { class: "sy-shelf" }, ...f.items.map((item) => productTile(el, item))),
          ),
        ),
      ),
    ),
    ui.when(count === 0, () =>
      el(
        "div",
        { class: "sy-empty" },
        el("h1", {}, "No matching objects"),
        el("p", {}, "Try another collection or widen the price range."),
        el("a", { href: "/" }, "Clear filters"),
      ),
    ),
    el("div", { class: "sy-motion-host", "aria-hidden": "true" }),
    el(
      "div",
      { class: "sy-strip" },
      el(
        "span",
        { class: "sy-help" },
        el("i", { class: "sy-target", "aria-hidden": "true" }),
        el("span", { class: "sy-surface-help" }, "Drag to explore"),
        el("span", { class: "sy-rows-help" }, "Scroll to explore"),
      ),
      ui.when(count > 0, () =>
        el(
          "div",
          { class: "sy-zoom", role: "group", "aria-label": "Canvas zoom" },
          el("button", { type: "button", "aria-label": "Zoom out", "data-zoom": "-" }, "−"),
          el("button", { type: "button", "aria-label": "Reset canvas position and zoom", "data-zoom": "home" }, "100%"),
          el("button", { type: "button", "aria-label": "Zoom in", "data-zoom": "+" }, "+"),
        ),
      ),
    ),
  )
}

interface Artwork extends ArtPosition {
  image: HTMLImageElement
}

function artworkAt(root: HTMLElement) {
  const viewport = root.getBoundingClientRect()
  const images = new Map<string, Artwork>()
  const center = viewport.left + viewport.width / 2
  const mid = viewport.top + viewport.height / 2
  const distance = (art: Artwork) => Math.hypot(art.left + art.width / 2 - center, art.top + art.height / 2 - mid)
  for (const image of root.querySelectorAll<HTMLImageElement>(".sy-object img")) {
    const box = image.getBoundingClientRect()
    if (!box.width || !box.height || !image.naturalWidth) continue
    const scale = Math.min(box.width / image.naturalWidth, box.height / image.naturalHeight)
    const width = image.naturalWidth * scale,
      height = image.naturalHeight * scale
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

function rearrange(root: HTMLElement, previous: Map<string, ArtPosition>, signal: AbortSignal) {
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

const wrap = (n: number, size: number) => n - Math.round(n / size) * size

function floorPainter(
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
    const firstCol = Math.floor(-x / width),
      firstRow = Math.floor(-y / height)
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
    const width = sheet.offsetWidth * camera.zoom,
      height = sheet.offsetHeight * camera.zoom
    const x = wrapCamera ? wrap(camera.x, width) : camera.x
    const y = wrapCamera ? wrap(camera.y, height) : camera.y
    tileViewport(x, y, width, height)
    world.style.transform = `translate3d(${x}px,${y}px,0) scale(${camera.zoom})`
    floor.style.backgroundPosition = `${x}px ${y}px`
    floor.style.backgroundSize = `${24 * camera.zoom}px ${24 * camera.zoom}px`
  }
}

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
    const width = sheet.offsetWidth * camera.zoom,
      height = sheet.offsetHeight * camera.zoom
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
    const fromX = camera.x,
      fromY = camera.y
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

function mountCatalog(
  root: HTMLElement,
  tools: ViewTools,
  signal: AbortSignal,
  key: string,
  layout: Layout,
  memory: Memory,
) {
  if (root.closest("[inert]")) return
  const { document: doc } = tools
  const win = doc.defaultView!
  const floor = root.querySelector<HTMLElement>(".sy-floor")
  const world = root.querySelector<HTMLElement>(".sy-world")
  const sheet = root.querySelector<HTMLElement>(".sy-sheet")
  const mirrorHost = root.querySelector<HTMLElement>(".sy-mirror-host")
  // What the catalog being left handed this one, if it was meant for this address.
  const incoming = Option.getOrUndefined(
    Option.filter(MutableRef.get(memory.arriving), (handed) => handed.href === key),
  )

  const camera = { ...(incoming?.camera ?? memory.cameras.get(key) ?? { x: 0, y: 0, zoom: 1 }) }
  const zoomLabel = root.querySelector<HTMLElement>("[data-zoom=home]")
  const menu = root.querySelector<HTMLDetailsElement>(".sy-filters")!
  const abort = { signal }
  let mode: Mode = SubscriptionRef.getUnsafe(layout.mode)

  const draw = floor && world && sheet && mirrorHost ? floorPainter(floor, world, sheet, mirrorHost, signal) : undefined
  const paint = (wrapCamera = true) => {
    draw?.(camera, wrapCamera)
    if (zoomLabel) zoomLabel.textContent = Math.round(camera.zoom * 100) + "%"
  }
  function setMode(next: Mode) {
    mode = next
    root.dataset.mode = next
    paint()
  }
  setMode(mode)
  let endMotion: (() => void) | undefined
  // The layout is the level's: whichever catalog's buttons choose it, every catalog on
  // screen follows, and moves its objects from where they were.
  tools.follow(layout.mode, (next) => {
    if (mode === next) return
    endMotion?.()
    const before = win.matchMedia("(prefers-reduced-motion: reduce)").matches ? undefined : artworkAt(root)
    setMode(next)
    if (before) endMotion = rearrange(root, before, signal)
  })

  function preserveFloor(href: string, focus?: string) {
    const positions = new Map<string, ArtPosition>()
    if (!win.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const [slug, { left, top, width, height }] of artworkAt(root))
        positions.set(slug, { left, top, width, height })
    }
    MutableRef.set(
      memory.arriving,
      Option.some({
        href,
        positions,
        colors: win.getComputedStyle(root).backgroundColor,
        camera: { ...camera },
        focus,
      }),
    )
  }
  root.addEventListener(
    "click",
    (e) => {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const link = (e.target as Element).closest<HTMLAnchorElement>("a[href]")
      if (link?.dataset.product && mode === "surface") {
        const art = link.querySelector(".sy-photo")!.getBoundingClientRect()
        MutableRef.set(
          memory.picked,
          Option.some({
            slug: link.dataset.product,
            zoom: camera.zoom,
            x: art.left + art.width / 2,
            y: art.top + art.height / 2,
          }),
        )
      }
      if (!link || !/^\/(?:$|collections\/|categories\/)/.test(link.pathname)) return
      preserveFloor(link.pathname + link.search, link.matches(":focus-visible") ? "filter" : undefined)
    },
    abort,
  )
  if (incoming) {
    const frame = win.requestAnimationFrame(() => {
      if (!root.isConnected || signal.aborted) return
      if (Option.getOrUndefined(MutableRef.get(memory.arriving)) === incoming)
        MutableRef.set(memory.arriving, Option.none())
      if (incoming.focus === "filter") menu.querySelector("summary")?.focus({ preventScroll: true })
      else if (incoming.focus) {
        menu.open = true
        menu.querySelector<HTMLInputElement>(`input[name="${incoming.focus}"]`)?.focus({ preventScroll: true })
      }
      if (incoming.positions.size) {
        paint()
        endMotion = rearrange(root, incoming.positions, signal)
        const to = win.getComputedStyle(root).backgroundColor
        if (to !== incoming.colors) {
          for (const panel of root.querySelectorAll<HTMLElement>(".sy-floor,.sy-rows,.sy-strip,.sy-toolbar")) {
            const fade = panel.animate([{ backgroundColor: incoming.colors }, { backgroundColor: to }], {
              duration: 500,
            })
            signal.addEventListener("abort", () => fade.cancel(), { once: true })
          }
        }
      }
    })
    signal.addEventListener("abort", () => win.cancelAnimationFrame(frame), { once: true })
  }
  doc.addEventListener(
    "pointerdown",
    (e) => {
      if (menu.open && !menu.contains(e.target as Node)) menu.open = false
    },
    abort,
  )
  root.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && menu.open) {
        menu.open = false
        menu.querySelector("summary")?.focus()
      }
    },
    abort,
  )
  const form = menu.querySelector("form")!
  const ranges = Array.from(form.querySelectorAll("input"))
  function setPrice(event: Event) {
    const [lo, hi] = ranges
    if (lo.valueAsNumber > hi.valueAsNumber) {
      const changed = event.target === hi ? hi : lo
      changed.value = event.target === hi ? lo.value : hi.value
    }
    for (const input of ranges) {
      const label = input.labels?.[0]
      const output = label?.querySelector("output")
      if (output) output.textContent = money(input.valueAsNumber)
    }
  }
  function applyPrice(event: Event) {
    const params = new URLSearchParams(tools.url.search)
    for (const input of ranges) {
      const initial = input.name === lower ? input.min : input.max
      if (input.value === initial) params.delete(input.name)
      else params.set(input.name, input.value)
    }
    const href = tools.url.pathname + (params.size ? "?" + params.toString() : "")
    if (href !== key) {
      const focus = event.target instanceof HTMLInputElement ? event.target.name : "filter"
      preserveFloor(href, focus)
      tools.navigate(href, { history: "replace" })
    } else menu.open = false
  }
  form.addEventListener("input", setPrice, abort)
  form.addEventListener("change", applyPrice, abort)
  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault()
      applyPrice(event)
    },
    abort,
  )
  if (!floor || !world || !sheet) return

  const closing = key === "/" ? Option.getOrUndefined(MutableRef.get(memory.closing)) : undefined
  MutableRef.set(memory.closing, Option.none())
  let returned = false
  const observer = new ResizeObserver(() => {
    paint()
    if (returned || !closing || mode !== "surface") return
    returned = true
    root.dataset.returningProduct = ""
    const tile = Array.from(sheet.querySelectorAll<HTMLElement>("[data-product]")).find(
      (node) => node.dataset.product === closing.slug,
    )
    if (!tile) return
    camera.zoom = closing.zoom
    paint()
    const box = tile.querySelector(".sy-photo")!.getBoundingClientRect()
    camera.x += wrap(
      closing.art.left + closing.art.width / 2 - box.left - box.width / 2,
      sheet.offsetWidth * camera.zoom,
    )
    camera.y += wrap(
      closing.art.top + closing.art.height / 2 - box.top - box.height / 2,
      sheet.offsetHeight * camera.zoom,
    )
    paint()
    if (!win.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      endMotion = rearrange(root, new Map([[closing.slug, closing.art]]), signal)
    }
  })
  observer.observe(sheet)
  observer.observe(floor)
  sheet.addEventListener(
    "focusin",
    (event) => {
      const card = (event.target as Element).closest<HTMLElement>("a:focus-visible")
      if (!card) return
      const item = card.getBoundingClientRect(),
        lens = floor.getBoundingClientRect()
      if (item.left >= lens.left && item.right <= lens.right && item.top >= lens.top && item.bottom <= lens.bottom)
        return
      const worldRect = world.getBoundingClientRect()
      camera.x = worldRect.left + (lens.width - item.width) / 2 - item.left
      camera.y = worldRect.top + (lens.height - item.height) / 2 - item.top
      paint(false)
    },
    abort,
  )
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect()
      memory.cameras.delete(key)
      memory.cameras.set(key, { ...camera })
      if (memory.cameras.size > 40) memory.cameras.delete(memory.cameras.keys().next().value!)
    },
    { once: true },
  )
  function zoomAt(value: number, x: number, y: number) {
    const next = Math.max(0.7, Math.min(1.8, value))
    const ratio = next / camera.zoom
    camera.x = x - (x - camera.x) * ratio
    camera.y = y - (y - camera.y) * ratio
    camera.zoom = next
    paint()
  }
  function zoomCenter(factor: number) {
    zoomAt(camera.zoom * factor, floor!.clientWidth / 2, floor!.clientHeight / 2)
  }
  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-zoom]")) {
    button.addEventListener(
      "click",
      () => {
        if (button.dataset.zoom === "home") {
          Object.assign(camera, { x: 0, y: 0, zoom: 1 })
          paint()
        } else zoomCenter(button.dataset.zoom === "+" ? 1.15 : 1 / 1.15)
      },
      abort,
    )
  }
  floor.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault()
      const delta = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? floor.clientHeight : 1
      if (event.ctrlKey || event.metaKey) {
        const rect = floor.getBoundingClientRect()
        zoomAt(
          camera.zoom * Math.exp(-event.deltaY * delta * 0.012),
          event.clientX - rect.left,
          event.clientY - rect.top,
        )
      } else {
        camera.x -= event.deltaX * delta
        camera.y -= event.deltaY * delta
        paint()
      }
    },
    { signal, passive: false },
  )
  doc.addEventListener(
    "keydown",
    (event) => {
      const target = event.target as HTMLElement | null
      if (
        mode !== "surface" ||
        menu.open ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        target?.closest(
          "input, textarea, select, button, summary, [contenteditable], dialog, [role=dialog], [inert]",
        ) ||
        doc.querySelector("dialog[open], [role=dialog][aria-modal=true]") ||
        (target !== doc.body && target !== doc.documentElement && !root.contains(target))
      )
        return
      const step = event.shiftKey ? 180 : 68
      switch (event.key) {
        case "ArrowLeft":
          camera.x += step
          break
        case "ArrowRight":
          camera.x -= step
          break
        case "ArrowUp":
          camera.y += step
          break
        case "ArrowDown":
          camera.y -= step
          break
        case "+":
        case "=":
          zoomCenter(1.15)
          break
        case "-":
          zoomCenter(1 / 1.15)
          break
        default:
          return
      }
      event.preventDefault()
      paint()
    },
    abort,
  )

  type Point = { x: number; y: number }
  const pointers = new Map<number, Point>()
  let origin: Point = { x: 0, y: 0 }
  let dragged = false
  const center = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  floor.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0) return
      const p = { x: e.clientX, y: e.clientY }
      if (!pointers.size) {
        origin = p
        dragged = false
      }
      pointers.set(e.pointerId, p)
      if (pointers.size > 1) dragged = true
    },
    abort,
  )
  floor.addEventListener(
    "pointermove",
    (e) => {
      const old = pointers.get(e.pointerId)
      if (!old) return
      const point = { x: e.clientX, y: e.clientY }
      const peer = [...pointers].find(([id]) => id !== e.pointerId)?.[1]
      if (!dragged && distance(origin, point) <= 5) return
      dragged = true
      if (!floor.hasPointerCapture(e.pointerId)) floor.setPointerCapture(e.pointerId)
      floor.dataset.dragging = "true"
      pointers.set(e.pointerId, point)
      if (peer) {
        const rect = floor.getBoundingClientRect()
        const before = center(old, peer),
          after = center(point, peer)
        const ratio = distance(point, peer) / Math.max(distance(old, peer), 1)
        zoomAt(camera.zoom * ratio, before.x - rect.left, before.y - rect.top)
        camera.x += after.x - before.x
        camera.y += after.y - before.y
      } else {
        camera.x += point.x - old.x
        camera.y += point.y - old.y
      }
      paint()
    },
    abort,
  )
  function end(e: PointerEvent) {
    pointers.delete(e.pointerId)
    if (!pointers.size) delete floor!.dataset.dragging
  }
  win.addEventListener("pointerup", end, abort)
  win.addEventListener("pointercancel", end, abort)
  floor.addEventListener(
    "click",
    (event) => {
      if (dragged && event.detail > 0) {
        event.preventDefault()
        event.stopImmediatePropagation()
        dragged = false
      }
    },
    { capture: true, signal },
  )
  floor.addEventListener("dragstart", (event) => event.preventDefault(), abort)
}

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
