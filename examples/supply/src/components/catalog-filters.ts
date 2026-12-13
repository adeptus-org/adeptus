import { Option } from "effect"
import { Page } from "@adeptus/core/web"
import type { Catalog, Facet } from "../domain/data"
import { CatalogLayout } from "../services"
import { formatPrice, type UI } from "../views/shared"

export const PRICE_MIN = "filter.v.price.gte"
export const PRICE_MAX = "filter.v.price.lte"

function syncPriceOutputs(event: Event) {
  const form = event.currentTarget as HTMLFormElement
  const ranges = Array.from(form.querySelectorAll("input"))
  const [lo, hi] = ranges
  if (lo && hi && lo.valueAsNumber > hi.valueAsNumber) {
    const changed = event.target === hi ? hi : lo
    changed.value = event.target === hi ? lo.value : hi.value
  }
  for (const input of ranges) {
    const output = input.labels?.[0]?.querySelector("output")
    if (output) output.textContent = formatPrice.format(input.valueAsNumber)
  }
}

export function catalogFilters(ui: UI, data: Catalog, url: URL, title: string) {
  const { el } = ui
  const min = Number(url.searchParams.get(PRICE_MIN) ?? 0)
  const max = Number(url.searchParams.get(PRICE_MAX) ?? data.maxPrice)
  const priceSearch = new URLSearchParams()
  if (min > 0) priceSearch.set(PRICE_MIN, String(min))
  if (max < data.maxPrice) priceSearch.set(PRICE_MAX, String(max))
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
    {
      class: "sy-filters",
      on: {
        keydown: (event) => {
          const menu = event.currentTarget as HTMLDetailsElement
          if (event.key === "Escape" && menu.open) {
            menu.open = false
            menu.querySelector("summary")?.focus()
          }
        },
      },
    },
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
        { action: url.pathname, method: "get", class: "sy-prices", on: { input: syncPriceOutputs } },
        el("h3", {}, "Price range"),
        priceInput(PRICE_MIN, "Minimum", min),
        priceInput(PRICE_MAX, "Maximum", max),
        el("button", { type: "submit" }, "Apply prices"),
      ),
    ),
  )
}

/** The two buttons that choose every catalog's layout. They follow it: whichever
 * catalog's are pressed, each catalog's buttons are drawn again, and nothing else of it. */
export const ModeButtons = Page.component(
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
