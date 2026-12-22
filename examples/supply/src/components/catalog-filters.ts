import { Effect, MutableRef, Option } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Popover } from "@adeptus/ui/popover"
import { Slider } from "@adeptus/ui/slider"
import type { Catalog, Facet } from "../domain/data"
import { CatalogLayout } from "../services"
import { FloorMemory } from "../services/floor-memory"
import { formatPrice } from "../views/shared"

export const PRICE_MIN = "filter.v.price.gte"
export const PRICE_MAX = "filter.v.price.lte"

interface Prices {
  readonly min: number
  readonly max: number
}

// A catalog opened from another by keyboard puts the focus back on its filter button.
const arrivalFocusRef = Page.ref<HTMLButtonElement, { readonly href: string }>()(
  Effect.fnUntraced(function* (button, { href }, tools, signal) {
    const memory = yield* FloorMemory
    const handed = Option.filter(MutableRef.get(memory.arriving), (incoming) => incoming.href === href)
    if (Option.isNone(handed) || handed.value.focus !== "filter") return
    const window = tools.document.defaultView
    if (!window) return
    const frame = window.requestAnimationFrame(() => button.focus({ preventScroll: true }))
    signal.addEventListener("abort", () => window.cancelAnimationFrame(frame), { once: true })
  }),
)

export interface CatalogFiltersProps {
  readonly data: Catalog
  readonly url: URL
  readonly title: string
  /** Hands the next catalog what this one looked like, before a filter replaces it. */
  readonly leaving: (href: string, focus: string | undefined) => void
}

/** The filter menu: collections, categories and a price range over the catalog on screen. */
export const CatalogFilters = Page.component(
  {
    uses: { nav: Navigator },
    state: () => ({
      open: false,
      // What the sliders show while they move, for the address it started from.
      draft: undefined as (Prices & { readonly from: string }) | undefined,
      menu: Popover.local({ id: "catalog-filters" }),
      min: Slider.local<number>({ id: "price-min", name: PRICE_MIN }),
      max: Slider.local<number>({ id: "price-max", name: PRICE_MAX }),
      apply: Button.local({ id: "price-apply", type: "submit" }),
    }),
  },
  (props: CatalogFiltersProps, { nav }, ui) => {
    const { el } = ui
    const { data, url, title } = props
    const { open, draft, menu, min, max, apply } = ui.state.value
    const here = url.pathname + url.search
    const fromUrl: Prices = {
      min: Number(url.searchParams.get(PRICE_MIN) ?? 0),
      max: Number(url.searchParams.get(PRICE_MAX) ?? data.maxPrice),
    }
    const prices = draft && draft.from === here ? draft : fromUrl
    const priceSearch = new URLSearchParams()
    if (fromUrl.min > 0) priceSearch.set(PRICE_MIN, String(fromUrl.min))
    if (fromUrl.max < data.maxPrice) priceSearch.set(PRICE_MAX, String(fromUrl.max))
    const query = priceSearch.size ? "?" + priceSearch.toString() : ""
    const setOpen = (next: boolean) => ui.state.update((s) => ({ ...s, open: next }))
    // The thumbs never pass each other: the one moving stops at the other.
    const moved = (now: Prices, bound: keyof Prices, value: number): Prices =>
      bound === "min" ? { ...now, min: Math.min(value, now.max) } : { ...now, max: Math.max(value, now.min) }
    const move = (bound: keyof Prices, value: number) =>
      ui.state.update((s) => ({
        ...s,
        draft: { ...moved(s.draft && s.draft.from === here ? s.draft : fromUrl, bound, value), from: here },
      }))
    const applyPrices = (chosen: Prices, focus: string) =>
      Effect.suspend(() => {
        const params = new URLSearchParams(url.search)
        for (const [name, value, initial] of [
          [PRICE_MIN, chosen.min, 0],
          [PRICE_MAX, chosen.max, data.maxPrice],
        ] as const) {
          if (value === initial) params.delete(name)
          else params.set(name, String(value))
        }
        const href = url.pathname + (params.size ? "?" + params.toString() : "")
        if (href === here) return setOpen(false)
        props.leaving(href, focus)
        return nav.go(href, { history: "replace" })
      })
    // A commit reads the value the slider just moved to, drawn or not yet.
    const commit = (bound: keyof Prices, name: string) => (value: number) =>
      applyPrices(moved(prices, bound, value), name)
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
    function priceSlider(handle: typeof min, bound: keyof Prices, name: string, label: string) {
      return handle.render(
        {
          min: 0,
          max: data.maxPrice,
          step: 1,
          value: prices[bound],
          onValueChange: (value) => move(bound, value),
          onValueCommit: commit(bound, name),
        },
        () =>
          Slider.Root(
            ui,
            handle,
            { attrs: { class: "sy-range" } },
            el("span", {}, label, el("output", {}, formatPrice.format(prices[bound]))),
            Slider.Control(
              ui,
              handle,
              { attrs: { class: "sy-range-control" } },
              Slider.Track(
                ui,
                handle,
                { attrs: { class: "sy-range-track" } },
                Slider.Indicator(ui, handle, { attrs: { class: "sy-range-fill" } }),
                Slider.Thumb(ui, handle, { ariaLabel: label + " price in USD", attrs: { class: "sy-range-thumb" } }),
              ),
            ),
            Slider.Input(ui, handle),
          ),
      )
    }
    return menu.render({ open, onOpenChange: setOpen }, () =>
      el(
        "div",
        { class: "sy-filters", "data-open": open ? "" : undefined },
        Popover.Trigger(
          ui,
          menu,
          { attrs: { class: "sy-filters-toggle", ref: arrivalFocusRef({ href: here }) } },
          el("i", { class: "sy-filter-icon", "aria-hidden": "true" }),
          el("span", {}, title),
          el("span", { class: "sy-chevron", "aria-hidden": "true" }),
        ),
        Popover.Content(
          ui,
          menu,
          {
            slotProps: { side: "bottom", align: "start", sideOffset: 4, alignOffset: -4 },
            attrs: { class: "sy-filter-menu", "aria-label": "Filter catalog" },
          },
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
            {
              action: url.pathname,
              method: "get",
              class: "sy-prices",
              on: {
                submit: (event) => {
                  event.preventDefault()
                  return applyPrices(prices, "filter")
                },
              },
            },
            el("h3", {}, "Price range"),
            priceSlider(min, "min", PRICE_MIN, "Minimum"),
            priceSlider(max, "max", PRICE_MAX, "Maximum"),
            apply.render({}, () => Button.Root(ui, apply, {}, "Apply prices")),
          ),
        ),
      ),
    )
  },
)

/** The two buttons that choose every catalog's layout. They follow it: whichever
 * catalog's are pressed, each catalog's buttons are drawn again, and nothing else of it. */
export const ModeButtons = Page.component(
  {
    uses: { layout: CatalogLayout },
    follows: ({ layout }) => ({ mode: layout.mode }),
    state: () => ({ surface: Button.local({ id: "mode-surface" }), rows: Button.local({ id: "mode-rows" }) }),
  },
  (_props: {}, { layout }, ui, { mode }) =>
    ui.el(
      "div",
      { class: "sy-modes", role: "group", "aria-label": "Catalog view" },
      ...(["surface", "rows"] as const).map((choice) => {
        const button = ui.state.value[choice]
        return button.render({}, () =>
          Button.Root(
            ui,
            button,
            {
              attrs: {
                "data-mode-button": choice,
                "aria-pressed": String(choice === mode),
                on: { click: () => layout.choose(choice) },
              },
            },
            ui.el("i", { class: "sy-mode-icon sy-icon-" + choice, "aria-hidden": "true" }),
            choice === "surface" ? "Surface" : "Rows",
          ),
        )
      }),
    ),
)
