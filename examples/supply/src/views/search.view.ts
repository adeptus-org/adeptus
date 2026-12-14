import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import type { Catalog } from "../domain/data"

const searchInputRef = Page.ref<HTMLInputElement>()((input, tools, signal) =>
  Effect.sync(() => {
    let timer: ReturnType<typeof setTimeout>
    input.addEventListener(
      "input",
      () => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          const q = input.value.trim()
          tools.navigate(q ? "/search?" + new URLSearchParams({ q }) : "/search", { history: "replace" })
        }, 180)
      },
      { signal },
    )
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true })
  }),
)

export const searchView = (
  page: { readonly data: Catalog; readonly search: { readonly q?: string | undefined } },
  ui: Page.TemplateUI,
) => {
  const { el } = ui
  const query = page.search.q ?? ""
  return el(
    "section",
    { class: "search-page" },
    el(
      "div",
      { class: "search-head" },
      el("h1", { tabindex: -1, "data-router-focus": "" }, "Product index"),
      el("a", { href: "/", "aria-label": "Close search" }, "Close ×"),
    ),
    el(
      "form",
      { method: "get", action: "/search", role: "search", class: "search-form" },
      el("input", {
        name: "q",
        type: "search",
        value: query,
        placeholder: "Search products",
        "aria-label": "Search products",
        autocomplete: "off",
        ref: searchInputRef(),
      }),
      el("button", { type: "submit" }, "Search"),
    ),
    el(
      "nav",
      { class: "suggestions", "aria-label": "Suggestions" },
      ...["cap", "tee", "sticker"].map((q) => el("a", { href: "/search?" + new URLSearchParams({ q }) }, q)),
    ),
    el("p", { class: "search-count", role: "status" }, String(page.data.products.length) + " products"),
    ...page.data.collections.map((collection) => {
      const matches = page.data.products.filter((product) => product.collection === collection.slug)
      return ui.when(matches.length > 0, () =>
        el(
          "section",
          { class: "search-group" },
          el("h2", {}, collection.name),
          el(
            "ul",
            {},
            ...matches.map((product) =>
              el(
                "li",
                {},
                el(
                  "a",
                  { href: "/products/" + product.slug },
                  el("img", {
                    src: product.image,
                    alt: "",
                    width: 54,
                    height: 54,
                    loading: "lazy",
                    "data-router-flight": "product-art",
                  }),
                  el("span", {}, product.name),
                  el("small", {}, "$" + product.price),
                ),
              ),
            ),
          ),
        ),
      )
    }),
    ui.when(page.data.products.length === 0, () =>
      el("p", {}, "No products match this search. ", el("a", { href: "/search" }, "Show all products")),
    ),
  )
}
