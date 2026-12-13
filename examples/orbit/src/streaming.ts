import { Page } from "effect-router/web"
import { type Packet, type Scenario } from "./data"
import { icon, type Icon, utc } from "./graphics"
import { streaming } from "./routes"
import { heading } from "./shell"

const modes: readonly [Scenario, string][] = [
  ["normal", "Normal"],
  ["slow", "Red lenta"],
  ["reverse", "Orden inverso"],
  ["fault", "Fallo parcial"],
]

const packet = (ui: Page.TemplateUI, name: string, symbol: Icon, policy: string, info: string) => {
  const head = () => ui.el("h2", {}, icon(ui, symbol, 20), name)
  const tail = () => ui.el("div", { class: "packet-policy" }, ui.el("code", {}, policy), ui.el("p", {}, info))
  return {
    loading: () =>
      ui.el(
        "section",
        { class: "card packet pending", "data-packet": "loading" },
        head(),
        ui.el("div", { class: "skeletons", role: "status" }, "Esperando respuesta…"),
        tail(),
      ),
    ready: (p: Packet) =>
      ui.el(
        "section",
        { class: "card packet", "data-packet": "ready" },
        head(),
        ui.el("strong", {}, p.reading),
        ui.el("div", { class: "arrived" }, icon(ui, "tick", 15), p.elapsed, " ms · ", utc(p.at), " UTC"),
        tail(),
      ),
    error: () =>
      ui.el(
        "section",
        { class: "card packet error", "data-packet": "error" },
        head(),
        ui.el("strong", {}, "Sin datos"),
        ui.el("div", { role: "alert" }, icon(ui, "warn", 16), "Fallo del sensor"),
        tail(),
      ),
  }
}

export const streamingView = Page.template(streaming, (page, ui) => {
  const mode = page.search.mode ?? "normal"
  const run = Number(page.search.run ?? 1)
  const href = (scenario: Scenario, n: number) => page.href(streaming, { search: { mode: scenario, run: String(n) } })
  const next = (run % 99999999) + 1
  return ui.el(
    "article",
    {},
    heading(ui, "Streaming", "Tres sensores de Aura se resuelven en paralelo. Cada panel llega en su propia región."),
    ui.el(
      "section",
      { class: "card scenarios" },
      ui.el(
        "div",
        { class: "mode-picker" },
        ...modes.map(([value, label]) =>
          ui.el(
            "a",
            { href: href(value, run), "data-router-link": value, "aria-current": value === mode ? "true" : undefined },
            label,
          ),
        ),
      ),
      ui.el(
        "a",
        { class: "orb-btn primary", href: href(mode, next), "data-router-link": "next-run" },
        icon(ui, "play", 14),
        "Nueva ejecución",
      ),
    ),
    ui.el(
      "div",
      { class: "packet-row" },
      ui.stream(
        page.resources.attitude,
        packet(ui, "Inclinación", "globe", "staleTime · 60 s", "Entrada del router con vigencia fija."),
      ),
      ui.stream(
        page.resources.thermal,
        packet(
          ui,
          "Temperatura",
          "waves",
          "max-age=8, must-revalidate",
          "Al vencer, la lectura espera la revalidación.",
        ),
      ),
      ui.stream(
        page.resources.spectrum,
        packet(ui, "Frecuencia", "signal", "no-store", "El recurso se vuelve a pedir en cada visita."),
      ),
    ),
    ui.el(
      "section",
      { class: "card stream-guide" },
      ui.el(
        "div",
        {},
        ui.el("h2", {}, "Ejecución ", run),
        ui.el(
          "p",
          {},
          "Vuelve a la misma URL para observar la caché. Una nueva ejecución cambia las claves de las tres consultas. Los tiempos miden el trabajo en el servidor.",
        ),
      ),
      ui.el(
        "div",
        { class: "inline-actions" },
        ui.when(mode === "fault", () =>
          ui.el(
            "a",
            { class: "orb-btn", href: href("normal", next), "data-router-link": "recover" },
            "Restablecer sensores",
          ),
        ),
        ui.el(
          "button",
          { class: "orb-btn", on: { click: () => window.location.reload() } },
          icon(ui, "refresh"),
          import.meta.env.MODE === "csr" ? "Recargar con CSR" : "Recargar con SSR",
        ),
      ),
    ),
  )
})
