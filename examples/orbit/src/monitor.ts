import { Boolean as Bool } from "effect"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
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
    state: () => Button.local({ id: "signal-playback" }),
  },
  (_, { live }, ui, { link }) => {
    const playback = ui.state.value
    return playback.render({}, () =>
      Bool.match(link.sse === "paused", {
        onTrue: () =>
          Button.Root(
            ui,
            playback,
            { attrs: { class: "orb-btn primary", on: { click: () => live.resume("sse") } } },
            icon(ui, "play", 15),
            "Resume signal",
          ),
        onFalse: () =>
          Button.Root(
            ui,
            playback,
            { attrs: { class: "orb-btn", on: { click: () => live.pause("sse") } } },
            icon(ui, "pause", 15),
            "Pause signal",
          ),
      }),
    )
  },
)

const RefreshPasses = Page.component(
  { name: "RefreshPasses", state: () => Button.local({ id: "refresh-passes", type: "submit" }) },
  (intent: { name: "intent"; value: "refresh" }, _, ui) => {
    const refresh = ui.state.value
    return refresh.render({}, () =>
      Button.Root(
        ui,
        refresh,
        { attrs: { ...intent, class: "small-btn", title: "Refresh passes", "aria-label": "Refresh passes" } },
        icon(ui, "refresh", 16),
      ),
    )
  },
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
          ui.el("h2", {}, "Upcoming passes"),
          ui.el("form", { method: "post" }, RefreshPasses(ui, page.intent("refresh"))),
        ),
        ui.stream(page.resources.passes, {
          loading: () => ui.el("div", { class: "skeletons", role: "status" }, "Loading contact windows…"),
          ready: (rows) => schedule(ui, rows),
          error: () => ui.el("p", { role: "alert" }, "Connection lost. Refresh passes to try again."),
        }),
      ),
    ),
  )
})
