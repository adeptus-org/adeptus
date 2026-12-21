import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { productTile, type TileOptions } from "../components/product-tile"
import type { Catalog } from "../domain/data"
import type { ArtPosition, Camera } from "../services/floor-memory"
import type { El } from "./shared"

export const wrap = (n: number, size: number) => n - Math.round(n / size) * size

/** The lens (the floor) and the sheet it looks at, as last measured. */
export interface FloorSize {
  readonly floorWidth: number
  readonly floorHeight: number
  readonly sheetWidth: number
  readonly sheetHeight: number
}

/** What a camera shows through the lens: where the live sheet is, and the copies of it
 * that fill the lens's exposed edges. */
export interface Lens {
  readonly x: number
  readonly y: number
  readonly zoom: number
  readonly mirrors: ReadonlyArray<readonly [col: number, row: number]>
}

/** Keeps the live sheet nearest the lens and mirrors only the sheets that intersect it. A
 * one-object filtered sheet can repeat many times vertically; the full catalog usually
 * needs one copy. Without a measured size nothing moves, as the server draws it. */
export function lensOf(camera: Camera, size: FloorSize | undefined): Lens | undefined {
  if (!size || !size.sheetWidth || !size.sheetHeight) return undefined
  const width = size.sheetWidth * camera.zoom
  const height = size.sheetHeight * camera.zoom
  const x = camera.unwrapped ? camera.x : wrap(camera.x, width)
  const y = camera.unwrapped ? camera.y : wrap(camera.y, height)
  const mirrors: Array<readonly [number, number]> = []
  const lastCol = Math.ceil((size.floorWidth - x) / width)
  const lastRow = Math.ceil((size.floorHeight - y) / height)
  for (let row = Math.floor(-y / height); row < lastRow; row++) {
    for (let col = Math.floor(-x / width); col < lastCol; col++) {
      if (row || col) mirrors.push([col, row])
    }
  }
  return { x, y, zoom: camera.zoom, mirrors }
}

export const worldStyle = (lens: Lens | undefined) =>
  lens ? `transform:translate3d(${lens.x}px,${lens.y}px,0) scale(${lens.zoom})` : undefined

export const floorStyle = (lens: Lens | undefined) =>
  lens
    ? `background-position:${lens.x}px ${lens.y}px;background-size:${24 * lens.zoom}px ${24 * lens.zoom}px`
    : undefined

/** Every drawn image of a floor's products, by the copy it is in: what a flight measures. */
export type ArtRegistry = Map<HTMLImageElement, { readonly slug: string; readonly copy: string }>

export const artRef = Page.ref<
  HTMLImageElement,
  { readonly registry: ArtRegistry; readonly slug: string; readonly copy: string }
>()((image, { registry, slug, copy }, _tools, signal) =>
  Effect.sync(() => {
    registry.set(image, { slug, copy })
    signal.addEventListener("abort", () => registry.delete(image), { once: true })
  }),
)

const sized = (size: FloorSize | undefined, part: "floor" | "sheet", element: HTMLElement): FloorSize => {
  const now = size ?? { floorWidth: 0, floorHeight: 0, sheetWidth: 0, sheetHeight: 0 }
  return part === "floor"
    ? { ...now, floorWidth: element.clientWidth, floorHeight: element.clientHeight }
    : { ...now, sheetWidth: element.offsetWidth, sheetHeight: element.offsetHeight }
}

/** The elements of a floor its handlers and refs read: where things are, never what they show. */
export interface Held {
  root?: HTMLElement
  floor?: HTMLElement
  world?: HTMLElement
  sheet?: HTMLElement
  anchor?: HTMLElement
  readonly panels: Set<HTMLElement>
}

export type HeldPart = "floor" | "world" | "sheet" | "anchor" | "panel"

/** Holds one element of a floor for as long as it is drawn. The lens and its sheet are also
 * measured, whenever they change size, into the state of whoever draws the floor, which
 * moves its camera by them. Made once for each kind of state. */
export const heldRef = <S extends { readonly size: FloorSize | undefined }>() =>
  Page.ref<
    HTMLElement,
    { readonly part: HeldPart; readonly held: Held; readonly update: Page.LocalState<S>["update"] }
  >()((element, { part, held, update }, tools, signal) =>
    Effect.sync(() => {
      if (part === "panel") held.panels.add(element)
      else held[part] = element
      signal.addEventListener(
        "abort",
        () => {
          if (part === "panel") held.panels.delete(element)
          else if (held[part] === element) held[part] = undefined
        },
        { once: true },
      )
      if (part !== "floor" && part !== "sheet") return
      const observer = new ResizeObserver(() =>
        tools.run(update((state) => ({ ...state, size: sized(state.size, part, element) }))),
      )
      observer.observe(element)
      signal.addEventListener("abort", () => observer.disconnect(), { once: true })
    }),
  )

/** Keys a drawn image by its copy: the live sheet, a mirror at its place, the rows. */
export const copyKey = (copy: string, slug: string) => copy + "|" + slug

/** How a floor is drawn now: where its camera is and what its tiles show. */
export interface FloorDrawing {
  readonly lens: Lens | undefined
  readonly registry?: ArtRegistry
  /** Images hidden while a flight lands on them, by `copyKey`. */
  readonly hidden?: ReadonlySet<string>
  readonly tile?: (slug: string) => Pick<TileOptions, "featured" | "image">
  readonly sheetRef?: Page.TemplateAttributes["ref"]
  readonly worldRef?: Page.TemplateAttributes["ref"]
}

export function floorWorld(
  el: El,
  data: Catalog,
  title: string,
  total: string,
  section: string | undefined,
  includeCollections: boolean,
  drawing: FloorDrawing,
) {
  const sheet = (copy: string, live: boolean) => {
    const products = data.products.flatMap((item, index) => {
      const tile = productTile(el, item, {
        ...drawing.tile?.(item.slug),
        tabindex: live ? undefined : -1,
        hidden: drawing.hidden?.has(copyKey(copy, item.slug)),
        art: drawing.registry ? artRef({ registry: drawing.registry, slug: item.slug, copy }) : undefined,
      })
      if (!includeCollections || index < 5 || (index - 5) % 2 !== 0) return [tile]
      const collection = data.collections[(index - 5) / 2]
      if (!collection) return [tile]
      const href = collection.slug === "stickers" ? "/stickers" : "/collections/" + encodeURIComponent(collection.slug)
      return [
        tile,
        el(
          "a",
          { class: "sy-collection-card", href, tabindex: live ? undefined : -1 },
          el("small", {}, "Collection"),
          el("strong", {}, collection.name, el("span", { "aria-hidden": "true" }, " ↗")),
          el("span", {}, collection.count + " objects"),
        ),
      ]
    })
    return [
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
    ]
  }
  return el(
    "div",
    { class: "sy-world", style: worldStyle(drawing.lens), ref: drawing.worldRef },
    el("div", { class: "sy-sheet", ref: drawing.sheetRef }, ...sheet("sheet", true)),
    el(
      "div",
      { class: "sy-mirror-host", "aria-hidden": "true" },
      ...(drawing.lens?.mirrors ?? []).map(([col, row]) =>
        el(
          "div",
          {
            key: col + "," + row,
            class: "sy-sheet sy-mirror",
            "aria-hidden": "true",
            style: `left:${col * 100}%;top:${row * 100}%`,
          },
          ...sheet("mirror " + col + "," + row, false),
        ),
      ),
    ),
  )
}

export interface Artwork extends ArtPosition {
  readonly image: HTMLImageElement
  readonly copy: string
}

/** Where each product's art is on screen: the copy nearest the middle of `viewport`. */
export function artworkAt(registry: ArtRegistry, viewport: DOMRect) {
  const images = new Map<string, Artwork>()
  const center = viewport.left + viewport.width / 2
  const mid = viewport.top + viewport.height / 2
  const distance = (art: ArtPosition) => Math.hypot(art.left + art.width / 2 - center, art.top + art.height / 2 - mid)
  for (const [image, { slug, copy }] of registry) {
    const box = image.getBoundingClientRect()
    if (!box.width || !box.height || !image.naturalWidth) continue
    const scale = Math.min(box.width / image.naturalWidth, box.height / image.naturalHeight)
    const width = image.naturalWidth * scale
    const height = image.naturalHeight * scale
    const art = {
      image,
      copy,
      left: box.left + (box.width - width) / 2,
      top: box.top + (box.height - height) / 2,
      width,
      height,
    }
    const previous = images.get(slug)
    if (!previous || distance(art) < distance(previous)) images.set(slug, art)
  }
  return images
}

/** One product's art flying from where it was to where it is now, over the floor. */
export interface Flight {
  /** The flights started together share it: a later set ends the earlier one. */
  readonly generation: number
  readonly slug: string
  readonly copy: string
  readonly src: string
  readonly from: ArtPosition
  /** Where it lands, from the catalog's own top left corner. */
  readonly to: ArtPosition
  readonly shift: { readonly x: number; readonly y: number; readonly scale: number }
}

/** The flights from where each product's art was to where it is now, for the art in view. */
export function flightsBetween(
  previous: ReadonlyMap<string, ArtPosition>,
  now: Map<string, Artwork>,
  viewport: DOMRect,
  generation: number,
) {
  const visible = (art: ArtPosition) =>
    art.left < viewport.right &&
    art.top < viewport.bottom &&
    art.left + art.width > viewport.left &&
    art.top + art.height > viewport.top
  const flights: Array<Flight> = []
  for (const [slug, to] of now) {
    const from = previous.get(slug)
    if (!from || (!visible(from) && !visible(to))) continue
    flights.push({
      generation,
      slug,
      copy: to.copy,
      src: to.image.currentSrc || to.image.src,
      from,
      to: { left: to.left - viewport.left, top: to.top - viewport.top, width: to.width, height: to.height },
      shift: { x: from.left - to.left, y: from.top - to.top, scale: from.width / to.width },
    })
  }
  return flights
}

/** Flies a drawn ghost from where its art was. Once all have landed, or one was cut short,
 * the flights are over. Made once for each kind of state. */
export const flightRef = <S extends { readonly flights: ReadonlyArray<Flight> }>() =>
  Page.ref<
    HTMLImageElement,
    {
      readonly generation: number
      readonly shift: Flight["shift"]
      readonly update: Page.LocalState<S>["update"]
    }
  >()((ghost, { generation, shift, update }, tools, signal) =>
    Effect.sync(() => {
      const flight = ghost.animate(
        [{ transform: `translate(${shift.x}px, ${shift.y}px) scale(${shift.scale})` }, { transform: "none" }],
        { duration: 900, easing: "cubic-bezier(.15,.77,.22,1)", fill: "both" },
      )
      signal.addEventListener("abort", () => flight.cancel(), { once: true })
      const land = () =>
        tools.run(update((state) => (state.flights[0]?.generation === generation ? { ...state, flights: [] } : state)))
      flight.finished.then(land, land)
    }),
  )

/** The ghosts of the flights under way, over the floor. */
export const flightLayer = (
  el: El,
  flights: ReadonlyArray<Flight>,
  ref: (flight: Flight) => Page.TemplateAttributes<HTMLImageElement>["ref"],
) =>
  el(
    "div",
    { class: "sy-motion-host", "aria-hidden": "true" },
    ...(flights.length
      ? [
          el(
            "div",
            { class: "sy-mode-motion", "aria-hidden": "true" },
            ...flights.map((flight) =>
              el("img", {
                key: copyKey(flight.copy, flight.slug),
                src: flight.src,
                alt: "",
                draggable: false,
                decoding: "async",
                style: `left:${flight.to.left}px;top:${flight.to.top}px;width:${flight.to.width}px;height:${flight.to.height}px`,
                ref: ref(flight),
              }),
            ),
          ),
        ]
      : []),
  )
