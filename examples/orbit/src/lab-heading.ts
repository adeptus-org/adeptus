import { Boolean as Bool } from "effect"
import type { Page } from "@adeptus/core/web"
import { icon } from "./graphics"

export const labHeading = (ui: Page.TemplateUI, title: "Streaming" | "Regiones", other: string, next: string) =>
  ui.el(
    "div",
    { class: "orb-heading lab-heading" },
    ui.el(
      "div",
      { class: "lab-tabs" },
      ui.el("h1", { tabindex: -1, "data-router-focus": "" }, title),
      ui.el(
        "a",
        { href: other, "data-router-link": "other-lab" },
        Bool.match(title === "Streaming", {
          onTrue: () => "Probar regiones",
          onFalse: () => "Medir streaming",
        }),
        icon(ui, "arrow", 15),
      ),
    ),
    ui.el(
      "div",
      { class: "inline-actions" },
      ui.el(
        "button",
        { class: "orb-btn", type: "button", on: { click: () => window.location.reload() } },
        icon(ui, "refresh", 16),
        import.meta.env.MODE === "csr" ? "Recargar con CSR" : "Recargar con SSR",
      ),
      ui.el(
        "a",
        { class: "orb-btn primary", href: next, "data-router-link": "next-run" },
        icon(ui, "play", 14),
        "Nueva ejecución",
      ),
    ),
  )
