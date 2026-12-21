import { Effect, MutableRef } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"
import type { Catalog } from "../domain/data"

/** The search field and its button. What is typed replaces the address once typing pauses. */
const SearchFields = Page.component(
  {
    uses: { nav: Navigator },
    state: () => ({
      field: Input.local({ id: "search-q" }),
      submit: Button.local({ id: "search-submit", type: "submit" }),
      typed: MutableRef.make(""),
    }),
  },
  (props: { readonly query: string }, { nav }, ui) => {
    const { field, submit, typed } = ui.state.value
    // Only the last of quick keystrokes navigates: each waits, then gives way to a later one.
    const search = (value: string) =>
      Effect.gen(function* () {
        MutableRef.set(typed, value)
        yield* Effect.sleep("180 millis")
        if (MutableRef.get(typed) !== value) return
        const q = value.trim()
        yield* nav.go(q ? "/search?" + new URLSearchParams({ q }) : "/search", { history: "replace" })
      })
    return ui.el(
      "div",
      { class: "search-fields" },
      field.render({ onValueChange: search }, () =>
        Input.Root(ui, field, {
          attrs: {
            name: "q",
            type: "search",
            value: props.query,
            placeholder: "Search products",
            "aria-label": "Search products",
            autocomplete: "off",
          },
        }),
      ),
      submit.render({}, () => Button.Root(ui, submit, {}, "Search")),
    )
  },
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
    el("form", { method: "get", action: "/search", role: "search", class: "search-form" }, SearchFields(ui, { query })),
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
