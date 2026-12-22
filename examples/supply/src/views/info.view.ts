import { Navigator, Page } from "@adeptus/core/web"
import { Dialog } from "@adeptus/ui/dialog"
import type { Catalog } from "../domain/data"
import { CatalogFloor } from "./catalog.view"
import { fold, type UI } from "./shared"

const infoPages: Readonly<Record<string, { readonly title: string; readonly href: string }>> = {
  about: { title: "About", href: "/about" },
  faq: { title: "FAQs", href: "/faq" },
  "terms-of-service": { title: "Terms of service", href: "/terms-of-service" },
}

const MoveFold = fold("faq-move")
const VariantFold = fold("faq-variant")
const BagFold = fold("faq-bag")
const ShipFold = fold("faq-ship")

/** An information sheet over the catalog: `slug` names the sheet. */
export const infoPage = (slug: string) => (page: { readonly data: Catalog; readonly url: URL }, ui: Page.TemplateUI) =>
  ui.el(
    "div",
    { class: "sheet-scene" },
    ui.el(
      "div",
      { inert: true, "aria-hidden": "true", class: "sheet-backdrop" },
      CatalogFloor(ui, { data: page.data, url: new URL("/", page.url), interactive: false }),
    ),
    InfoSheet(ui, { slug }),
  )

function infoBody(id: string, ui: UI) {
  const { el } = ui
  return id === "faq"
    ? el(
        "div",
        { class: "sy-info-body" },
        MoveFold(ui, {
          summary: "How do I move around the catalog?",
          body: el("p", {}, "Drag the surface or use the arrow keys. For a list of products, switch to Rows."),
        }),
        VariantFold(ui, {
          summary: "How do I pick a variant?",
          body: el(
            "p",
            {},
            "Open a product and choose an option. The address remembers your selection, so you can share the same view.",
          ),
        }),
        BagFold(ui, {
          summary: "How do I change my bag?",
          body: el(
            "p",
            {},
            "Open Bag to change a quantity or remove a product. Your bag belongs to this browser session.",
          ),
        }),
        ShipFold(ui, {
          summary: "Will my order ship?",
          body: el(
            "p",
            {},
            "Switchyard is a demo shop. Bag updates run against its local catalog and no orders are fulfilled.",
          ),
        }),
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
          el("p", {}, "A session cookie links this browser to a demo bag. You can change or remove items any time."),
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
        )
}

/** The sheet itself: open while its page is shown. Escape closes it to the catalog. */
const InfoSheet = Page.component(
  { uses: { nav: Navigator }, state: () => ({ sheet: Dialog.local({ id: "info-sheet" }) }) },
  (props: { readonly slug: string }, { nav }, ui) => {
    const { el } = ui
    const { sheet } = ui.state.value
    const id = props.slug.replace(/^\//, "")
    const heading = infoPages[id]?.title ?? "About"
    return el(
      "section",
      { class: "sy-info", "aria-label": heading },
      el("a", { href: "/", class: "sy-info-dismiss", tabindex: -1, "aria-hidden": "true" }),
      sheet.render(
        {
          open: true,
          modal: false,
          onOpenChange: (open) => (open ? undefined : nav.go("/")),
        },
        () =>
          Dialog.Content(
            ui,
            sheet,
            { attrs: { class: "sy-info-sheet" } },
            el(
              "header",
              {},
              Dialog.Title(ui, sheet, { as: "h1", attrs: { tabindex: -1, "data-router-focus": "" } }, heading),
              el("a", { class: "sy-round-close", href: "/", "aria-label": `Close ${heading}` }, "×"),
            ),
            infoBody(id, ui),
            el(
              "nav",
              { class: "sy-info-links", "aria-label": "Store information" },
              ...Object.entries(infoPages)
                .filter(([key]) => key !== id)
                .map(([, { title, href }]) => el("a", { href }, title)),
            ),
          ),
      ),
    )
  },
)
