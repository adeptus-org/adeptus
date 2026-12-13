import { Page } from "@adeptus/core/web"
import { type Packet, type Scenario } from "./data"
import { icon, type Icon, utc } from "./graphics"
import { Waterfall } from "./timing/view"
import { delays, spectrumPolicy } from "./timing/delays"
import timingSource from "./timing/delays.ts?raw"
import resourceSource from "./timing/resources.ts?raw"
import type { Sensor } from "./timing/model"
import { regions, streaming } from "./routes"
import { labHeading } from "./lab-heading"

const modes: readonly [Scenario, string][] = [
  ["normal", "Normal"],
  ["reverse", "Frecuencia rápida"],
  ["once", "Entrega única"],
  ["client", "Solo cliente"],
  ["cacheable", "Con caché"],
  ["zero", "Vigencia cero"],
  ["random", "Aleatoria"],
  ["slow", "Red lenta"],
  ["fault", "Fallo parcial"],
]

const hints = {
  normal: "Compara el tiempo del sensor con su primera aparición en el DOM.",
  reverse:
    "SSR descubre no-store al leer Frecuencia. Compara el inicio de la petición del navegador con el fin del HTML.",
  once: "Con SSR, Frecuencia puede viajar en el HTML de esta visita. La respuesta no-store se vuelve a pedir al regresar.",
  client:
    "El servidor deja Frecuencia pendiente. La lectura empieza en el navegador, incluso al abrir la página con SSR.",
  cacheable: "Mismas latencias que Frecuencia rápida. La única diferencia es la vigencia de 8 s.",
  zero: "Mismas latencias. El resultado puede viajar en un parche y estar vencido al hidratar.",
  random: "Las latencias cambian con cada nueva ejecución. La misma URL permite repetirlas.",
  slow: "Cambia de escenario antes de que llegue Frecuencia para probar la cancelación.",
  fault: "Temperatura falla. Comprueba que las demás regiones se resuelvan por separado.",
} satisfies Record<Scenario, string>

const packet = (ui: Page.TemplateUI, sensor: Sensor, name: string, symbol: Icon, policy: string, info: string) => {
  const head = () => ui.el("h2", {}, icon(ui, symbol, 20), name)
  const tail = () => ui.el("div", { class: "packet-policy" }, ui.el("code", {}, policy), ui.el("p", {}, info))
  return {
    loading: () =>
      ui.el(
        "section",
        { class: "card packet pending", "data-sensor": sensor, "data-packet": "loading" },
        head(),
        ui.el("div", { class: "skeletons", role: "status" }, "Esperando respuesta…"),
        tail(),
      ),
    ready: (p: Packet) =>
      ui.el(
        "section",
        { class: "card packet", "data-sensor": sensor, "data-packet": "ready" },
        head(),
        ui.el("strong", {}, p.reading),
        ui.el("div", { class: "arrived" }, icon(ui, "tick", 15), "Sensor ", p.elapsed, " ms · ", utc(p.at), " UTC"),
        tail(),
      ),
    error: () =>
      ui.el(
        "section",
        { class: "card packet error", "data-sensor": sensor, "data-packet": "error" },
        head(),
        ui.el("strong", {}, "Sin datos"),
        ui.el("div", { role: "alert" }, icon(ui, "warn", 16), "Fallo del sensor"),
        tail(),
      ),
  }
}

export const streamingView = Page.template(streaming, (page, ui) => {
  const mode = page.search.mode ?? "normal"
  const run = page.search.run ?? "1"
  const href = (scenario: Scenario, n: string) => page.href(streaming, { search: { mode: scenario, run: n } })
  const next = String((Number(run) % 99999999) + 1)
  const [inclination, temp, frequency] = delays(mode, run)
  const policy = spectrumPolicy(mode).replace("private, ", "")
  return ui.el(
    "article",
    { "data-experiment": mode, class: "stream-lab" },
    labHeading(ui, "Streaming", page.href(regions), href(mode, next)),
    ui.el(
      "section",
      { class: "scenarios card" },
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
        "p",
        { class: "mode-hint" },
        "Ejecución ",
        run,
        " · ",
        hints[mode],
        " ",
        ui.el(
          "strong",
          {},
          import.meta.env.MODE === "csr"
            ? "Este servidor usa CSR."
            : "Al cambiar de escenario, recarga para probar SSR.",
        ),
      ),
    ),
    ui.el(
      "div",
      { class: "packet-row" },
      ui.stream(
        page.resources.attitude,
        packet(ui, "attitude", "Inclinación", "globe", "staleTime · 60 s", inclination + " ms simulados"),
      ),
      ui.stream(
        page.resources.thermal,
        packet(ui, "thermal", "Temperatura", "waves", "max-age=8, must-revalidate", temp + " ms simulados"),
      ),
      ui.stream(
        page.resources.spectrum,
        packet(ui, "spectrum", "Frecuencia", "signal", policy, frequency + " ms simulados"),
      ),
    ),
    Waterfall(ui, { key: mode + "-" + run, run: mode + "-" + run }),
    ui.el(
      "details",
      { class: "card timing-source" },
      ui.el("summary", {}, "Ver el código de entrega de los recursos", ui.el("code", {}, "timing/resources.ts")),
      ui.el("pre", { tabindex: 0 }, ui.el("code", {}, resourceSource.trim())),
    ),
    ui.el(
      "details",
      { class: "card timing-source" },
      ui.el("summary", {}, "Ver el código de latencias y caché", ui.el("code", {}, "timing/delays.ts")),
      ui.el("pre", { tabindex: 0 }, ui.el("code", {}, timingSource.trim())),
    ),
    ui.el(
      "div",
      { class: "stream-guide" },
      ui.el(
        "p",
        {},
        "Para repetir las mismas claves, abre Operaciones y vuelve con Atrás. Nueva ejecución cambia las claves.",
      ),
      ui.when(mode === "fault", () =>
        ui.el(
          "a",
          { class: "orb-btn", href: href("normal", next), "data-router-link": "recover" },
          "Restablecer sensores",
        ),
      ),
    ),
  )
})
