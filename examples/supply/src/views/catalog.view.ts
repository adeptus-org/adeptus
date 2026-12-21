import { Effect, MutableRef, Option, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { CatalogFilters, ModeButtons } from "../components/catalog-filters"
import { productTile } from "../components/product-tile"
import type { Catalog } from "../domain/data"
import { filterCatalog } from "../domain/filter"
import { CatalogLayout } from "../services"
import type { CatalogMode as Mode } from "../services"
import { FloorMemory, home } from "../services/floor-memory"
import type { ArtPosition, Camera } from "../services/floor-memory"
import {
  artRef,
  artworkAt,
  copyKey,
  flightLayer,
  flightRef,
  flightsBetween,
  floorStyle,
  floorWorld,
  heldRef,
  lensOf,
  type ArtRegistry,
  type Flight,
  type FloorSize,
  type Held,
} from "./catalog-surface"
import { pageTitle } from "./shared"

type Memory = FloorMemory["Service"]

interface Point {
  readonly x: number
  readonly y: number
}

/** The pointers pressed on the floor: one drags it, two pinch it. Read and written as the
 * pointer's events come, before the floor is drawn again. */
interface Gesture {
  readonly pointers: Map<number, Point>
  origin: Point
  dragged: boolean
}

interface CatalogState {
  readonly size: FloorSize | undefined
  readonly flights: ReadonlyArray<Flight>
  readonly dragging: boolean
  /** A product closed onto this catalog: its objects do not play their entrance. */
  readonly returning: boolean
  readonly registry: ArtRegistry
  readonly held: Held
  readonly gesture: Gesture
  readonly generation: MutableRef.MutableRef<number>
  readonly zoomOut: ReturnType<typeof Button.local>
  readonly zoomHome: ReturnType<typeof Button.local>
  readonly zoomIn: ReturnType<typeof Button.local>
}

type Update = Page.LocalState<CatalogState>["update"]

const held = heldRef<CatalogState>()
const fly = flightRef<CatalogState>()

const reducedMotion = (window: Window) => window.matchMedia("(prefers-reduced-motion: reduce)").matches

const nextFrame = (window: Window) =>
  Effect.callback<void>((resume) => {
    const frame = window.requestAnimationFrame(() => resume(Effect.void))
    return Effect.sync(() => window.cancelAnimationFrame(frame))
  })

/** The flights from where each product's art was to where it is drawn now. */
const flyFrom = (
  root: HTMLElement,
  previous: ReadonlyMap<string, ArtPosition>,
  registry: ArtRegistry,
  generation: MutableRef.MutableRef<number>,
  update: Update,
) =>
  Effect.suspend(() => {
    const viewport = root.getBoundingClientRect()
    const flights = flightsBetween(
      previous,
      artworkAt(registry, viewport),
      viewport,
      MutableRef.incrementAndGet(generation),
    )
    return update((state) => ({ ...state, flights }))
  })

/** Where to put the camera so the art of a tile, measured now, lands on `target` at `zoom`. */
function cameraOver(held: Held, photo: Element, zoom: number, target: Point): Camera | undefined {
  const { floor, world } = held
  if (!floor || !world || !world.offsetWidth) return undefined
  const lens = floor.getBoundingClientRect()
  const origin = world.getBoundingClientRect()
  const drawn = origin.width / world.offsetWidth
  const box = photo.getBoundingClientRect()
  const centerX = (box.left + box.width / 2 - origin.left) / drawn
  const centerY = (box.top + box.height / 2 - origin.top) / drawn
  return { x: target.x - lens.left - zoom * centerX, y: target.y - lens.top - zoom * centerY, zoom }
}

// A catalog arrives where the one it replaces left off, and a product closes onto the home
// where its art was. Projected inventory and its HTTP confirmation usually describe
// identical objects: the ref stays across those two updates of one address.
const catalogRef = Page.ref<
  HTMLElement,
  {
    readonly href: string
    readonly signature: string
    readonly registry: ArtRegistry
    readonly held: Held
    readonly generation: MutableRef.MutableRef<number>
    readonly update: Update
  }
>()(
  Effect.fnUntraced(function* (root, { href, registry, held, generation, update }, tools, signal) {
    const layout = yield* CatalogLayout
    const memory = yield* FloorMemory
    const window = tools.document.defaultView
    if (!window || root.closest("[inert]")) return
    held.root = root
    const settle = (work: Effect.Effect<void>) =>
      tools.run(Effect.andThen(Effect.andThen(nextFrame(window), nextFrame(window)), work))

    // The layout is the level's: whichever catalog's buttons choose it, every catalog on
    // screen follows, and moves its objects from where they were.
    let mode: Mode = SubscriptionRef.getUnsafe(layout.mode)
    tools.follow(layout.mode, (next) => {
      if (mode === next) return
      mode = next
      if (reducedMotion(window)) return
      const before = artworkAt(registry, root.getBoundingClientRect())
      settle(flyFrom(root, before, registry, generation, update))
    })

    // What the catalog being left handed this one, if it was meant for this address.
    const incoming = Option.filter(MutableRef.get(memory.arriving), (handed) => handed.href === href)
    if (Option.isSome(incoming)) {
      const arriving = incoming.value
      settle(
        Effect.suspend(() => {
          if (!root.isConnected) return Effect.void
          if (Option.getOrUndefined(MutableRef.get(memory.arriving)) === arriving)
            MutableRef.set(memory.arriving, Option.none())
          if (!arriving.positions.size) return Effect.void
          const to = window.getComputedStyle(root).backgroundColor
          if (to !== arriving.colors) {
            for (const panel of held.panels) {
              const fade = panel.animate([{ backgroundColor: arriving.colors }, { backgroundColor: to }], {
                duration: 500,
              })
              signal.addEventListener("abort", () => fade.cancel(), { once: true })
            }
          }
          return flyFrom(root, arriving.positions, registry, generation, update)
        }),
      )
    }

    // A product can hand its camera back only to a visible surface. Consume that handoff on
    // arrival so a later switch from rows keeps the saved zoom.
    const closing = Option.filter(
      MutableRef.getAndSet(memory.closing, Option.none()),
      () => href === "/" && mode === "surface",
    )
    if (Option.isNone(closing)) return
    const { slug, zoom, art } = closing.value
    settle(
      Effect.gen(function* () {
        const image = Array.from(registry).find(([, drawn]) => drawn.slug === slug && drawn.copy === "sheet")?.[0]
        const photo = image?.parentElement
        if (!photo) return
        const camera = cameraOver(held, photo, zoom, { x: art.left + art.width / 2, y: art.top + art.height / 2 })
        if (!camera) return
        yield* update((state) => ({ ...state, returning: true }))
        yield* memory.move(href, () => camera)
        if (reducedMotion(window)) return
        yield* Effect.andThen(Effect.andThen(nextFrame(window), nextFrame(window)), () =>
          flyFrom(root, new Map([[slug, art]]), registry, generation, update),
        )
      }),
    )
  }),
)

export interface CatalogFloorProps {
  readonly data: Catalog
  readonly url: URL
  /** A catalog drawn behind a sheet is only seen: nothing of it moves or listens. */
  readonly interactive?: boolean
}

/** A catalog, laid out as the level says: every catalog on screen follows the same choice. */
export const CatalogFloor = Page.component(
  {
    uses: { layout: CatalogLayout, memory: FloorMemory },
    follows: ({ layout, memory }) => ({ mode: layout.mode, cameras: memory.cameras }),
    state: (): CatalogState => ({
      size: undefined,
      flights: [],
      dragging: false,
      returning: false,
      registry: new Map(),
      held: { panels: new Set() },
      gesture: { pointers: new Map(), origin: { x: 0, y: 0 }, dragged: false },
      generation: MutableRef.make(0),
      zoomOut: Button.local({ id: "catalog-zoom-out" }),
      zoomHome: Button.local({ id: "catalog-zoom-home" }),
      zoomIn: Button.local({ id: "catalog-zoom-in" }),
    }),
  },
  (props: CatalogFloorProps, { memory }, ui, { mode, cameras }) => catalogView(props, ui, memory, mode, cameras),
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

export const catalogPage = (page: { readonly data: Catalog; readonly url: URL }, ui: Page.TemplateUI) =>
  priced(page.data, page.url, ui)

/** The title of a collection or a category, by the facet its slug names. */
export const catalogHead =
  (kind: "collections" | "categories") =>
  (
    page:
      | { readonly _tag: "Ready"; readonly data: Catalog; readonly params: { readonly slug: string } }
      | { readonly _tag: "Failed" },
  ) => {
    if (page._tag === "Failed") return {}
    const facet = page.data[kind].find((f) => f.slug === page.params.slug)
    return { title: pageTitle(facet?.name ?? (kind === "collections" ? "Collection not found" : "Category not found")) }
  }

const center = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** The camera at `value` zoom, held still at the lens point `x`, `y`. */
const zoomAt =
  (value: number, x: number, y: number) =>
  (camera: Camera): Camera => {
    const zoom = Math.max(0.7, Math.min(1.8, value))
    const ratio = zoom / camera.zoom
    return { x: x - (x - camera.x) * ratio, y: y - (y - camera.y) * ratio, zoom }
  }

const panBy =
  (dx: number, dy: number) =>
  (camera: Camera): Camera => ({ x: camera.x + dx, y: camera.y + dy, zoom: camera.zoom })

const modified = (event: MouseEvent | KeyboardEvent) => event.metaKey || event.ctrlKey || event.shiftKey || event.altKey

function catalogView(
  props: CatalogFloorProps,
  ui: Page.TemplateUI & { readonly state: Page.LocalState<CatalogState> },
  memory: Memory,
  mode: Mode,
  cameras: ReadonlyMap<string, Camera>,
) {
  const { el } = ui
  const { data, url } = props
  const interactive = props.interactive ?? true
  const state = ui.state.value
  const { registry, gesture, size } = state
  const update = ui.state.update
  const key = url.pathname + url.search
  const camera = cameras.get(key) ?? home
  const lens = interactive ? lensOf(camera, size) : undefined
  const hidden = new Set(state.flights.map((flight) => copyKey(flight.copy, flight.slug)))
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

  const move = (change: (camera: Camera) => Camera) => memory.move(key, change)
  const zoomCenter = (factor: number) =>
    move((now) => zoomAt(now.zoom * factor, (size?.floorWidth ?? 0) / 2, (size?.floorHeight ?? 0) / 2)(now))
  const part = (name: "floor" | "world" | "sheet" | "panel") =>
    interactive ? held({ part: name, held: state.held, update }) : undefined

  // The catalog being left hands the next one where its objects were, its colors and its
  // camera, and what had the focus.
  const leaving = (href: string, focus: string | undefined) =>
    Effect.gen(function* () {
      const { root } = state.held
      const window = root?.ownerDocument.defaultView
      if (!root || !window) return
      const positions = new Map<string, ArtPosition>()
      if (!reducedMotion(window)) {
        for (const [slug, { left, top, width, height }] of artworkAt(registry, root.getBoundingClientRect()))
          positions.set(slug, { left, top, width, height })
      }
      MutableRef.set(
        memory.arriving,
        Option.some({ href, positions, colors: window.getComputedStyle(root).backgroundColor, focus }),
      )
      const now = (yield* SubscriptionRef.get(memory.cameras)).get(key) ?? home
      yield* memory.move(href, () => now)
    })

  const endPointer = (event: PointerEvent) => {
    gesture.pointers.delete(event.pointerId)
    if (!gesture.pointers.size && state.dragging) return update((s) => ({ ...s, dragging: false }))
  }

  const floorEvents: NonNullable<Page.TemplateAttributes<HTMLDivElement>["on"]> = {
    pointerdown: (event) => {
      if (event.button !== 0) return
      // A pointer released outside the floor before is not pressed anymore.
      if (event.isPrimary) gesture.pointers.clear()
      const point = { x: event.clientX, y: event.clientY }
      if (!gesture.pointers.size) {
        gesture.origin = point
        gesture.dragged = false
      }
      gesture.pointers.set(event.pointerId, point)
      if (gesture.pointers.size > 1) gesture.dragged = true
    },
    pointermove: (event) => {
      const old = gesture.pointers.get(event.pointerId)
      if (!old) return
      if (!event.buttons) return endPointer(event)
      const point = { x: event.clientX, y: event.clientY }
      const peer = [...gesture.pointers].find(([id]) => id !== event.pointerId)?.[1]
      if (!gesture.dragged && distance(gesture.origin, point) <= 5) return
      gesture.dragged = true
      const floor = event.currentTarget
      if (!floor.hasPointerCapture(event.pointerId)) floor.setPointerCapture(event.pointerId)
      gesture.pointers.set(event.pointerId, point)
      const change = Option.match(Option.fromUndefinedOr(peer), {
        onNone: () => panBy(point.x - old.x, point.y - old.y),
        onSome: (other) => {
          const rect = floor.getBoundingClientRect()
          const before = center(old, other)
          const after = center(point, other)
          const ratio = distance(point, other) / Math.max(distance(old, other), 1)
          return (now: Camera) =>
            panBy(
              after.x - before.x,
              after.y - before.y,
            )(zoomAt(now.zoom * ratio, before.x - rect.left, before.y - rect.top)(now))
        },
      })
      return Effect.andThen(state.dragging ? Effect.void : update((s) => ({ ...s, dragging: true })), move(change))
    },
    pointerup: endPointer,
    pointercancel: endPointer,
    lostpointercapture: endPointer,
    // A drag is not a press: the link it started on is not followed.
    click: (event) => {
      if (gesture.dragged && event.detail > 0) {
        event.preventDefault()
        gesture.dragged = false
      }
    },
    dragstart: (event) => event.preventDefault(),
    wheel: (event) => {
      event.preventDefault()
      const floor = event.currentTarget
      const delta = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? floor.clientHeight : 1
      if (event.ctrlKey || event.metaKey) {
        const rect = floor.getBoundingClientRect()
        return move((now) =>
          zoomAt(
            now.zoom * Math.exp(-event.deltaY * delta * 0.012),
            event.clientX - rect.left,
            event.clientY - rect.top,
          )(now),
        )
      }
      return move(panBy(-event.deltaX * delta, -event.deltaY * delta))
    },
    // A link reached by keyboard comes into the middle of the lens when it is outside it.
    focusin: (event) => {
      const card = event.target instanceof Element ? event.target.closest("a:focus-visible") : null
      const { world } = state.held
      if (!card || !world) return
      const item = card.getBoundingClientRect()
      const lensBox = event.currentTarget.getBoundingClientRect()
      if (
        item.left >= lensBox.left &&
        item.right <= lensBox.right &&
        item.top >= lensBox.top &&
        item.bottom <= lensBox.bottom
      )
        return
      const origin = world.getBoundingClientRect()
      return move((now) => ({
        x: origin.left + (lensBox.width - item.width) / 2 - item.left,
        y: origin.top + (lensBox.height - item.height) / 2 - item.top,
        zoom: now.zoom,
        unwrapped: true,
      }))
    },
  }

  const rootEvents: NonNullable<Page.TemplateAttributes<HTMLElement>["on"]> = {
    click: (event) => {
      if (event.defaultPrevented || event.button || modified(event)) return
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null
      if (!link) return
      const product = link.getAttribute("data-product")
      const photo = link.firstElementChild
      if (product && photo && mode === "surface") {
        const art = photo.getBoundingClientRect()
        MutableRef.set(
          memory.picked,
          Option.some({
            slug: product,
            zoom: camera.zoom,
            x: art.left + art.width / 2,
            y: art.top + art.height / 2,
          }),
        )
      }
      if (!/^\/(?:$|collections\/|categories\/)/.test(link.pathname)) return
      return leaving(link.pathname + link.search, link.matches(":focus-visible") ? "filter" : undefined)
    },
    keydown: (event) => {
      const target = event.target instanceof Element ? event.target : null
      if (
        mode !== "surface" ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        target?.closest("input, textarea, select, button, summary, [contenteditable], dialog, [role=dialog], [inert]")
      )
        return
      const step = event.shiftKey ? 180 : 68
      const change = ((): Effect.Effect<void> | undefined => {
        switch (event.key) {
          case "ArrowLeft":
            return move(panBy(step, 0))
          case "ArrowRight":
            return move(panBy(-step, 0))
          case "ArrowUp":
            return move(panBy(0, step))
          case "ArrowDown":
            return move(panBy(0, -step))
          case "+":
          case "=":
            return zoomCenter(1.15)
          case "-":
            return zoomCenter(1 / 1.15)
          default:
            return undefined
        }
      })()
      if (!change) return
      event.preventDefault()
      return change
    },
  }

  const zoomButton = (
    handle: CatalogState["zoomIn"],
    zoom: string,
    label: string,
    text: string,
    press: () => Effect.Effect<void>,
  ) =>
    handle.render({}, () =>
      Button.Root(ui, handle, { attrs: { "aria-label": label, "data-zoom": zoom, on: { click: press } } }, text),
    )

  return el(
    "section",
    {
      class: "sy-catalog",
      "data-mode": mode,
      "data-catalog-theme": slug ?? section ?? "all",
      "data-returning-product": state.returning ? "" : undefined,
      on: interactive ? rootEvents : undefined,
      ref: interactive
        ? catalogRef({
            href: key,
            signature: JSON.stringify(data.products),
            registry,
            held: state.held,
            generation: state.generation,
            update,
          })
        : undefined,
    },
    el(
      "div",
      { class: "sy-toolbar", ref: part("panel") },
      CatalogFilters(ui, {
        data,
        url,
        title: facet || section === "stickers" ? title : "All objects",
        leaving,
      }),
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
          "data-dragging": state.dragging ? "true" : undefined,
          style: floorStyle(lens),
          on: interactive ? floorEvents : undefined,
          ref: part("floor"),
        },
        floorWorld(el, data, title, total, section, !section && !url.search, {
          lens,
          registry: interactive ? registry : undefined,
          hidden,
          sheetRef: part("sheet"),
          worldRef: part("world"),
        }),
      ),
    ),
    ui.when(count > 0, () =>
      el(
        "div",
        { class: "sy-rows", tabindex: -1, "aria-label": "Catalog rows", ref: part("panel") },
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
            el(
              "div",
              { class: "sy-shelf" },
              ...f.items.map((item) =>
                productTile(el, item, {
                  hidden: hidden.has(copyKey("rows", item.slug)),
                  art: interactive ? artRef({ registry, slug: item.slug, copy: "rows" }) : undefined,
                }),
              ),
            ),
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
    flightLayer(el, state.flights, (flight) => fly({ generation: flight.generation, shift: flight.shift, update })),
    el(
      "div",
      { class: "sy-strip", ref: part("panel") },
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
          zoomButton(state.zoomOut, "-", "Zoom out", "−", () => zoomCenter(1 / 1.15)),
          zoomButton(
            state.zoomHome,
            "home",
            "Reset canvas position and zoom",
            Math.round(camera.zoom * 100) + "%",
            () => move(() => home),
          ),
          zoomButton(state.zoomIn, "+", "Zoom in", "+", () => zoomCenter(1.15)),
        ),
      ),
    ),
  )
}
