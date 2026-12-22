import { Page } from "@adeptus/core/web"
import { Collapsible } from "@adeptus/ui/collapsible"
import { type Packet, type Scenario } from "./data"
import { icon, type Icon, utc } from "./graphics"
import { Waterfall } from "./timing/view"
import { markArrival } from "./timing/browser"
import { delays, spectrumPolicy } from "./timing/delays"
import timingSource from "./timing/delays.ts?raw"
import resourceSource from "./timing/resources.ts?raw"
import type { Sensor } from "./timing/model"
import { regions, streaming } from "./routes"
import { labHeading } from "./lab-heading"

const modes: readonly [Scenario, string][] = [
  ["normal", "Normal"],
  ["reverse", "Fast frequency"],
  ["once", "Deliver once"],
  ["client", "Client only"],
  ["cacheable", "Cached"],
  ["zero", "Zero freshness"],
  ["random", "Random"],
  ["slow", "Slow network"],
  ["fault", "Partial failure"],
]

const hints = {
  normal: "Compare the sensor’s response time with its first appearance in the DOM.",
  reverse:
    "SSR discovers no-store when reading Frequency. Compare the start of the browser request with the end of the HTML stream.",
  once: "SSR can include Frequency in this visit’s HTML. The browser requests the no-store response again when you return.",
  client: "The server leaves Frequency pending. The browser starts the read, even on a server-rendered page.",
  cacheable: "Same delays as Fast frequency, with an 8-second freshness window.",
  zero: "Same delays. The result may arrive in a patch and already be stale at hydration.",
  random: "Each run uses different delays. Reopen the same URL to repeat them.",
  slow: "Switch scenarios before Frequency arrives to test cancellation.",
  fault: "Temperature fails. Check that the other regions resolve independently.",
} satisfies Record<Scenario, string>

// Declare each source panel once with its own stable control id.
const sourcePanel = (id: string) =>
  Page.component(
    { name: "SourcePanel", state: () => ({ open: false, panel: Collapsible.local({ id }) }) },
    (props: { title: string; file: string; code: string }, _, ui) => {
      const { open, panel } = ui.state.value
      return panel.render(
        { open, onOpenChange: (next) => ui.state.update((state) => ({ ...state, open: next })) },
        () =>
          Collapsible.Root(
            ui,
            panel,
            { attrs: { class: "card timing-source" } },
            Collapsible.Trigger(ui, panel, {}, props.title, ui.el("code", {}, props.file)),
            Collapsible.Panel(ui, panel, {}, ui.el("pre", { tabindex: 0 }, ui.el("code", {}, props.code))),
          ),
      )
    },
  )
const ResourceSource = sourcePanel("resource-source")
const TimingSource = sourcePanel("timing-source")

const packet = (
  ui: Page.TemplateUI,
  run: string,
  sensor: Sensor,
  name: string,
  symbol: Icon,
  policy: string,
  info: string,
) => {
  const head = () => ui.el("h2", {}, icon(ui, symbol, 20), name)
  const tail = () => ui.el("div", { class: "packet-policy" }, ui.el("code", {}, policy), ui.el("p", {}, info))
  return {
    loading: () =>
      ui.el(
        "section",
        { class: "card packet pending", "data-sensor": sensor, "data-packet": "loading" },
        head(),
        ui.el("div", { class: "skeletons", role: "status" }, "Waiting for a response…"),
        tail(),
      ),
    ready: (p: Packet) =>
      ui.el(
        "section",
        { class: "card packet", "data-sensor": sensor, "data-packet": "ready", ref: markArrival({ run, sensor }) },
        head(),
        ui.el("strong", {}, p.reading),
        ui.el("div", { class: "arrived" }, icon(ui, "tick", 15), "Sensor ", p.elapsed, " ms · ", utc(p.at), " UTC"),
        tail(),
      ),
    error: () =>
      ui.el(
        "section",
        {
          class: "card packet error",
          "data-sensor": sensor,
          "data-packet": "error",
          ref: markArrival({ run, sensor }),
        },
        head(),
        ui.el("strong", {}, "No data"),
        ui.el("div", { role: "alert" }, icon(ui, "warn", 16), "Sensor failure"),
        tail(),
      ),
  }
}

export const streamingView = Page.template(streaming, (page, ui) => {
  const mode = page.search.mode ?? "normal"
  const run = page.search.run ?? "1"
  const key = mode + "-" + run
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
        "Run ",
        run,
        " · ",
        hints[mode],
        " ",
        ui.el(
          "strong",
          {},
          import.meta.env.MODE === "csr" ? "This server uses CSR." : "Reload after switching scenarios to test SSR.",
        ),
      ),
    ),
    ui.el(
      "div",
      { class: "packet-row" },
      ui.stream(
        page.resources.attitude,
        packet(ui, key, "attitude", "Inclination", "globe", "staleTime · 60 s", inclination + " ms simulated"),
      ),
      ui.stream(
        page.resources.thermal,
        packet(ui, key, "thermal", "Temperature", "waves", "max-age=8, must-revalidate", temp + " ms simulated"),
      ),
      ui.stream(
        page.resources.spectrum,
        packet(ui, key, "spectrum", "Frequency", "signal", policy, frequency + " ms simulated"),
      ),
    ),
    Waterfall(ui, { key, run: key }),
    ResourceSource(ui, {
      title: "View resource delivery code",
      file: "timing/resources.ts",
      code: resourceSource.trim(),
    }),
    TimingSource(ui, { title: "View timing and cache code", file: "timing/delays.ts", code: timingSource.trim() }),
    ui.el(
      "div",
      { class: "stream-guide" },
      ui.el("p", {}, "To reuse the same keys, open Operations and go Back. New run creates fresh keys."),
      ui.when(mode === "fault", () =>
        ui.el("a", { class: "orb-btn", href: href("normal", next), "data-router-link": "recover" }, "Reset sensors"),
      ),
    ),
  )
})
