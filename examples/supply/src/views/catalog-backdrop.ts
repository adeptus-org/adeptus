import { Effect, MutableRef, Option } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"
import type { Catalog } from "../domain/data"
import { GalleryArtwork } from "../services"
import { FloorMemory, home } from "../services/floor-memory"
import type { Camera } from "../services/floor-memory"
import { artworkAt, floorStyle, floorWorld, heldRef, lensOf, wrap } from "./catalog-surface"
import type { ArtRegistry, FloorSize, Held } from "./catalog-surface"
import type { UI } from "./shared"

interface BackdropState {
  readonly size: FloorSize | undefined
  readonly camera: Camera
  /** Whether the camera has found the product once: until then the server's picture shows. */
  readonly ready: boolean
  readonly moving: boolean
  readonly registry: ArtRegistry
  readonly held: Held
  /** The camera as last set, for what reads it between draws. */
  readonly live: MutableRef.MutableRef<Camera>
  /** The product and the measurements the camera was last brought to. */
  readonly focused: MutableRef.MutableRef<{ readonly slug: string; readonly dimensions: string } | undefined>
}

type Update = Page.LocalState<BackdropState>["update"]

const held = heldRef<BackdropState>()

const productPath = (slug: string) => "/products/" + encodeURIComponent(slug)

// The camera travels to the product drawn under the scene: from where the catalog left it
// when the product was picked there, from the product before, or straight there the first
// time. Bound to the product and the measured floor: either changing brings it there again.
const cameraRef = Page.ref<
  HTMLElement,
  {
    readonly slug: string | undefined
    readonly size: FloorSize | undefined
    readonly registry: ArtRegistry
    readonly held: Held
    readonly live: BackdropState["live"]
    readonly focused: BackdropState["focused"]
    readonly update: Update
  }
>()(
  Effect.fnUntraced(function* (root, { slug, size, registry, held, live, focused, update }, tools, signal) {
    const memory = yield* FloorMemory
    const view = tools.document.defaultView
    if (!view || !slug) return
    const window: Window = view
    // The product closes onto the home: where its object is now is where it flies back from,
    // whatever closed it (its link, Back, Escape).
    tools.beforePage((next) => {
      if (next.routeId !== "home") return
      const art = artworkAt(registry, root.getBoundingClientRect()).get(slug)
      if (art) MutableRef.set(memory.closing, Option.some({ slug, zoom: MutableRef.get(live).zoom, art }))
    })
    const { floor, world, anchor } = held
    if (!size || !floor || !world || !anchor || !size.floorWidth || !size.sheetHeight) return
    const dimensions = [size.floorWidth, size.floorHeight, size.sheetWidth, size.sheetHeight].join(",")
    const before = MutableRef.get(focused)
    if (before?.slug === slug && before.dimensions === dimensions) return
    const positioned = before !== undefined
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    let frame = 0
    const set = (camera: Camera, moving: boolean) => {
      MutableRef.set(live, camera)
      tools.run(update((now) => ({ ...now, camera, moving, ready: true })))
    }

    function focus(animate: boolean) {
      window.cancelAnimationFrame(frame)
      const image = Array.from(registry).find(([, drawn]) => drawn.slug === slug && drawn.copy === "sheet")?.[0]
      const photo = image?.parentElement
      if (!floor || !world || !anchor || !photo) return
      MutableRef.set(focused, { slug: slug ?? "", dimensions })
      // Where the product's art is on the sheet, whatever the camera drawn now.
      const lens = floor.getBoundingClientRect()
      const origin = world.getBoundingClientRect()
      const drawn = world.offsetWidth ? origin.width / world.offsetWidth : 1
      const box = photo.getBoundingClientRect()
      const local = {
        x: (box.left + box.width / 2 - origin.left) / drawn,
        y: (box.top + box.height / 2 - origin.top) / drawn,
      }
      // The same tile can appear on either side of the wrapping floor: the catalog left
      // where the one picked was on screen, so the scene continues from the visible copy.
      const picked = Option.filter(MutableRef.get(memory.picked), (item) => !positioned && item.slug === slug)
      MutableRef.set(memory.picked, Option.none())
      const now = MutableRef.get(live)
      const zoom = Option.match(picked, { onNone: () => now.zoom, onSome: (item) => item.zoom })
      const width = (size?.sheetWidth ?? 0) * zoom
      const height = (size?.sheetHeight ?? 0) * zoom
      const offsetTo = (camera: Camera, x: number, y: number) => ({
        x: wrap(x - lens.left - camera.x - zoom * local.x, width),
        y: wrap(y - lens.top - camera.y - zoom * local.y, height),
      })
      const from = Option.match(picked, {
        onNone: () => ({ x: now.x, y: now.y, zoom }),
        onSome: (item) => {
          const shift = offsetTo({ x: now.x, y: now.y, zoom }, item.x, item.y)
          return { x: now.x + shift.x, y: now.y + shift.y, zoom }
        },
      })
      // Travel to the nearest periodic copy of this product from the current frame.
      const target = anchor.getBoundingClientRect()
      const { x: dx, y: dy } = offsetTo(from, target.left, target.top)
      const travel = animate && (positioned || Option.isSome(picked)) && !motion.matches && Math.hypot(dx, dy) > 1
      const at = (progress: number): Camera => ({ x: from.x + dx * progress, y: from.y + dy * progress, zoom })
      if (!travel) return set(at(1), false)
      set(from, true)
      const start = window.performance.now()
      const tick = (time: number) => {
        // Reduced motion switched on during a travel lands it at once.
        const progress = motion.matches ? 1 : Math.min(1, (time - start) / 740)
        set(at(1 - (1 - progress) ** 3), progress < 1)
        if (progress < 1) frame = window.requestAnimationFrame(tick)
      }
      frame = window.requestAnimationFrame(tick)
    }

    // Another product travels there; a resized floor is caught up with at once.
    focus(before?.slug !== slug || !positioned)
    signal.addEventListener("abort", () => window.cancelAnimationFrame(frame), { once: true })
  }),
)

export function productBackdrop(data: Catalog, ui: UI, initialSlug?: string) {
  return ProductBackdrop(ui, { data, initialSlug })
}

const ProductBackdrop = Page.component(
  {
    uses: { gallery: GalleryArtwork, status: RouterStatus },
    follows: ({ gallery, status }) => ({ shown: gallery.shown, page: status.page }),
    state: (): BackdropState => ({
      size: undefined,
      camera: home,
      ready: false,
      moving: false,
      registry: new Map(),
      held: { panels: new Set() },
      live: MutableRef.make(home),
      focused: MutableRef.make(undefined),
    }),
  },
  (props: { readonly data: Catalog; readonly initialSlug: string | undefined }, _services, ui, { shown, page }) => {
    const { el } = ui
    const { data } = props
    const state = ui.state.value
    const update = ui.state.update
    const path = new URL(page.href, "http://supply.invalid").pathname.replace(/\/$/, "")
    const selected = data.products.find((item) => productPath(item.slug) === path)?.slug
    const initial = Option.fromNullishOr(data.products.find((item) => item.slug === props.initialSlug))
    const total = data.products.length + (data.products.length === 1 ? " object" : " objects")
    const lens = lensOf(state.camera, state.size)
    const camera = state.ready ? selected : undefined
    // What the sheet's gallery shows, the floor behind it shows: said through the scene's
    // level, not looked up in the document.
    const artwork = Option.filter(shown, (image) => image.slug === camera)
    return el(
      "div",
      {
        class: "sy-catalog sy-product-backdrop",
        inert: true,
        "aria-hidden": "true",
        "data-camera-product": camera,
        "data-camera-ready": state.ready ? "" : undefined,
        "data-camera-moving": state.moving ? "" : undefined,
        style: state.ready ? `--sy-camera-zoom:${state.camera.zoom}` : undefined,
        ref: cameraRef({
          slug: selected,
          size: state.size,
          registry: state.registry,
          held: state.held,
          live: state.live,
          focused: state.focused,
          update,
        }),
      },
      el(
        "div",
        { class: "sy-floor", style: floorStyle(lens), ref: held({ part: "floor", held: state.held, update }) },
        floorWorld(el, data, "Supply floor", total, undefined, true, {
          lens,
          registry: state.registry,
          tile: (slug) => ({
            featured: slug === camera,
            image: Option.getOrUndefined(
              Option.map(
                Option.filter(artwork, (image) => image.slug === slug),
                (image) => ({ src: image.image, detail: image.detail }),
              ),
            ),
          }),
          sheetRef: held({ part: "sheet", held: state.held, update }),
          worldRef: held({ part: "world", held: state.held, update }),
        }),
        el(
          "span",
          { class: "sy-camera-focus", ref: held({ part: "anchor", held: state.held, update }) },
          ui.option(initial, (first) =>
            el("img", { class: "sy-first-art", src: first.image, alt: "", fetchpriority: "high" }),
          ),
        ),
      ),
    )
  },
)
