import { Boolean as Bool } from "effect"
import { Page } from "@adeptus/core/web"
import type { Pass } from "./data"
import { Fleet } from "./fleet"
import { icon, utc } from "./graphics"
import { OrbitLive } from "./live"
import { mapPanel } from "./map"
import { monitor } from "./routes"
import { telemetry } from "./telemetry"

// Declare each panel once with its own stable server/client control id.
const MapPanel = mapPanel("orbit-lines")
const Telemetry = telemetry("monitor-metric")

const Playback = Page.component(
  {
    name: "Playback",
    uses: { live: OrbitLive },
    follows: ({ live }) => ({ link: live.link }),
  },
  (_, { live }, ui, { link }) =>
    Bool.match(link.sse === "paused", {
      onTrue: () =>
        ui.el(
          "button",
          { class: "orb-btn primary", on: { click: () => live.resume("sse") } },
          icon(ui, "play", 15),
          "Reanudar señal",
        ),
      onFalse: () =>
        ui.el(
          "button",
          { class: "orb-btn", on: { click: () => live.pause("sse") } },
          icon(ui, "pause", 15),
          "Pausar señal",
        ),
    }),
)

const schedule = (ui: Page.TemplateUI, rows: readonly Pass[]) =>
  ui.el(
    "ul",
    { class: "passes" },
    ...rows.map((pass) =>
      ui.el(
        "li",
        { key: pass.code },
        ui.el("span", { class: "dish" }, icon(ui, "dish", 19)),
        ui.el("strong", {}, pass.station),
        ui.el("span", { class: "pass-length" }, pass.duration, " min"),
        ui.el("time", {}, utc(pass.at), " UTC"),
      ),
    ),
  )

export const monitorView = Page.template(monitor, (page, ui) => {
  const id = page.search.sat ?? "aura"
  const { orbit } = page.data[id]
  return ui.el(
    "article",
    { class: "monitor" },
    ui.el(
      "div",
      { class: "orb-heading" },
      ui.el("h1", { tabindex: -1, "data-router-focus": "" }, "Monitor orbital"),
      Playback(ui, {}),
    ),
    ui.el(
      "div",
      { class: "monitor-grid" },
      MapPanel(ui, { id, orbit }),
      Fleet(ui, { selected: id, href: (sat) => page.href(monitor, { search: { sat } }) }),
      Telemetry(ui, { id }),
      ui.el(
        "section",
        { class: "card pass-card" },
        ui.el(
          "div",
          { class: "card-header" },
          ui.el("h2", {}, "Próximos pases"),
          ui.el(
            "form",
            { method: "post" },
            ui.el("input", { type: "hidden", name: "intent", value: "refresh" }),
            ui.el(
              "button",
              { type: "submit", class: "small-btn", title: "Actualizar pases", "aria-label": "Actualizar pases" },
              icon(ui, "refresh", 16),
            ),
          ),
        ),
        ui.stream(page.resources.passes, {
          loading: () => ui.el("div", { class: "skeletons", role: "status" }, "Recibiendo ventanas de contacto…"),
          ready: (rows) => schedule(ui, rows),
          error: () => ui.el("p", { role: "alert" }, "Enlace perdido. Actualiza los pases para reintentar."),
        }),
      ),
    ),
  )
})
