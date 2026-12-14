import { Page } from "@adeptus/core/web"
import type { Catalog } from "../domain/data"
import { CatalogFloor } from "./catalog.view"
import { closeOnEscapeRef, fold, type El } from "./shared"

const infoTitles: Readonly<Record<string, string>> = {
  about: "About",
  faq: "FAQs",
  "terms-of-service": "Terms of service",
}

/** An information sheet over the catalog: `slug` names the sheet. */
export const infoPage = (slug: string) => (page: { readonly data: Catalog; readonly url: URL }, ui: Page.TemplateUI) =>
  ui.el(
    "div",
    { class: "sheet-scene" },
    ui.el(
      "div",
      { inert: true, "aria-hidden": "true", class: "sheet-backdrop" },
      CatalogFloor(ui, { data: page.data, url: new URL("/", page.url) }),
    ),
    infoView(slug, ui.el),
  )

export function infoView(slug: string, el: El) {
  const id = slug.replace(/^\//, "")
  const heading = infoTitles[id] ?? "About"
  return el(
    "section",
    { class: "sy-info", "aria-label": heading, ref: closeOnEscapeRef() },
    el("a", { href: "/", class: "sy-info-dismiss", tabindex: -1, "aria-hidden": "true" }),
    el(
      "dialog",
      { open: true, class: "sy-info-sheet", "aria-label": heading },
      el(
        "header",
        {},
        el("h1", { tabindex: -1, "data-router-focus": "" }, heading),
        el("a", { class: "sy-round-close", href: "/", "data-close-sheet": "", "aria-label": `Close ${heading}` }, "×"),
      ),
      id === "faq"
        ? el(
            "div",
            { class: "sy-info-body" },
            fold(
              el,
              "How do I move around the catalog?",
              el("p", {}, "Drag the surface or use the arrow keys. For a list of products, switch to Rows."),
            ),
            fold(
              el,
              "How do I pick a variant?",
              el(
                "p",
                {},
                "Open a product and choose an option. The address remembers your selection, so you can share the same view.",
              ),
            ),
            fold(
              el,
              "How do I change my bag?",
              el(
                "p",
                {},
                "Open Bag to change a quantity or remove a product. Your bag belongs to this browser session.",
              ),
            ),
            fold(
              el,
              "Will my order ship?",
              el(
                "p",
                {},
                "Switchyard is a demo shop. Bag updates run against its local catalog and no orders are fulfilled.",
              ),
            ),
          )
        : id === "terms-of-service"
          ? el(
              "div",
              { class: "sy-info-body" },
              el(
                "p",
                {},
                "Switchyard Supply is a demonstration storefront. Its catalog, prices and stock are sample data.",
              ),
              el("h2", {}, "Your bag"),
              el(
                "p",
                {},
                "A session cookie links this browser to a demo bag. You can change or remove items any time.",
              ),
              el("h2", {}, "Orders"),
              el(
                "p",
                {},
                "Browsing this catalog and adding items to a bag does not create a purchase or collect a payment.",
              ),
            )
          : el(
              "div",
              { class: "sy-info-body" },
              el("p", { class: "sy-about-intro" }, "Tools for the workbench and the way home."),
              el(
                "p",
                {},
                "Switchyard Supply is a small catalog of portable objects, studio equipment and everyday wear. Explore the surface by hand, or open the index to find a particular piece.",
              ),
              el("a", { class: "sy-inline-link", href: "/" }, "Explore the catalog ↗"),
            ),
      el(
        "nav",
        { class: "sy-info-links", "aria-label": "Store information" },
        ...Object.entries(infoTitles)
          .filter(([key]) => key !== id)
          .map(([key, name]) => el("a", { href: `/${key}` }, name)),
      ),
    ),
  )
}
