import { Effect, MutableRef, Option, SubscriptionRef } from "effect"
import { Page } from "effect-router/web"
import type { ViewTools } from "effect-router/web"
import type { Catalog, Facet } from "../domain/data"
import { filterCatalog } from "../domain/filter"
import type { category, collection, home } from "../routes"
import { CatalogLayout } from "../services"
import type { CatalogMode as Mode } from "../services"
import { FloorMemory } from "../services/floor-memory"
import type { ArtPosition } from "../services/floor-memory"
import { artworkAt, floorPainter, floorWorld, productTile, rearrange, wrap } from "./catalog-surface"
import { formatPrice, pageTitle, type UI } from "./shared"

type Layout = CatalogLayout["Service"]
type Memory = FloorMemory["Service"]

const lower = "filter.v.price.gte"
const upper = "filter.v.price.lte"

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
      el("span", {}, label, el("output", {}, formatPrice.format(value))),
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

/** A catalog, laid out as the level says: every catalog on screen follows the same choice. */
export const CatalogFloor = Page.component(
  { uses: { layout: CatalogLayout } },
  (props: { readonly data: Catalog; readonly url: URL }, { layout }, ui) =>
    catalogView(props.data, props.url, ui, layout),
)

// Price is URL state over the inventory already on screen; changing it needs no network read.
function priced(data: Catalog, url: URL, ui: Page.TemplateUI) {
  const price = new URLSearchParams()
  for (const [bound, name] of [
    ["gte", "min"],
    ["lte", "max"],
  ]) {
    const value = url.searchParams.get("filter.v.price." + bound)
    if (value) price.set(name, value)
  }
  return CatalogFloor(ui, { data: price.size ? filterCatalog(data, price) : data, url })
}

export const catalogPage = <R extends typeof home | typeof collection | typeof category>(route: R) =>
  Page.template(route, (page, ui) => priced(page.data, page.url, ui))

export const catalogHead = <R extends typeof collection | typeof category>(
  route: R,
  kind: "collections" | "categories",
) =>
  Page.head(route, (page) => {
    const slug = (page.params as { readonly slug: string }).slug
    const facet = page.data[kind].find((f) => f.slug === slug)
    return { title: pageTitle(facet?.name ?? (kind === "collections" ? "Collection not found" : "Category not found")) }
  })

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
      if (output) output.textContent = formatPrice.format(input.valueAsNumber)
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
      const item = card.getBoundingClientRect()
      const lens = floor.getBoundingClientRect()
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
        const before = center(old, peer)
        const after = center(point, peer)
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
