import { Effect, Option, Schema } from "effect"
import { Page } from "@adeptus/core/web"
import { SegmentedControl } from "@adeptus/ui"
import { vehicle } from "./data"
import { icon } from "./graphics"
import { OrbitLive, type Sample, type SatelliteId } from "./live"

const Metric = Schema.Literals(["signal", "latency", "rate"])
type Metric = typeof Metric.Type

const series = {
  signal: { label: "Signal", unit: "dBm", color: "#b19bff", step: 8 },
  latency: { label: "Latency", unit: "ms", color: "#6dd7fe", step: 12 },
  rate: { label: "Download", unit: "Mbps", color: "#64dfb8", step: 10 },
} satisfies Record<Metric, object>

const graph = (ui: Page.TemplateUI, samples: readonly Sample[], metric: Metric, gradient: string) => {
  const { step, color, label, unit } = series[metric]
  const values = samples.map((sample) => sample[metric])
  const bottom = Math.floor(Math.min(...values) / step) * step
  const interval = Math.max(step, Math.ceil((Math.max(...values) - bottom) / 4))
  const top = bottom + interval * 4
  const y = (v: number) => 120 - (120 * (v - bottom)) / (top - bottom)
  const points = values.map((v, i) => [(i * 600) / (samples.length - 1), y(v)].join(",")).join(" ")
  const last = values[values.length - 1]
  return ui.el(
    "div",
    { class: "chart" },
    ui.el("div", { class: "scale-y" }, ...[0, 1, 2, 3, 4].map((i) => ui.el("span", {}, top - interval * i))),
    ui.el(
      "div",
      { class: "chart-plot" },
      ui.svg(
        "svg",
        {
          viewBox: "0 0 600 120",
          preserveAspectRatio: "none",
          role: "img",
          "aria-label":
            label +
            " over the last 60 seconds, from " +
            Math.min(...values) +
            " to " +
            Math.max(...values) +
            " " +
            unit,
        },
        ui.svg(
          "defs",
          {},
          ui.svg(
            "linearGradient",
            { id: gradient, x1: 0, x2: 0, y1: 0, y2: 1 },
            ui.svg("stop", { offset: "0%", "stop-color": color, "stop-opacity": 0.38 }),
            ui.svg("stop", { offset: "100%", "stop-color": color, "stop-opacity": 0.01 }),
          ),
        ),
        ...[0, 30, 60, 90, 120].map((at) =>
          ui.svg("line", {
            x1: 0,
            y1: at,
            x2: 600,
            y2: at,
            stroke: "#2c303f",
            "stroke-dasharray": "3 4",
          }),
        ),
        ui.svg("polygon", { points: "0,120 " + points + " 600,120", fill: `url(#${gradient})` }),
        ui.svg("polyline", {
          points,
          fill: "none",
          stroke: color,
          "stroke-width": 2,
          "stroke-linejoin": "round",
          "vector-effect": "non-scaling-stroke",
        }),
      ),
      ui.el("i", { class: "chart-tip", style: "top:" + y(last) / 1.2 + "%;background:" + color }),
      ui.el(
        "div",
        { class: "scale-x" },
        ...["−60 s", "−45 s", "−30 s", "−15 s", "Now"].map((text) => ui.el("span", {}, text)),
      ),
    ),
  )
}

export const telemetry = (controlId: string) =>
  Page.component(
    {
      name: "Telemetry",
      uses: { live: OrbitLive },
      follows: ({ live }) => ({ history: live.history }),
      state: () => {
        const selected = Metric.make("signal")
        return { metric: SegmentedControl.local<Metric>({ id: controlId, value: selected }), selected }
      },
    },
    (props: { id: SatelliteId }, _, ui, { history }) => {
      const { metric, selected } = ui.state.value
      const samples = history[props.id]
      const last = samples[samples.length - 1]
      const item = (value: Metric) =>
        SegmentedControl.Item(
          ui,
          metric,
          {
            slotProps: { value },
            attrs: { class: "metric-choice" },
          },
          series[value].label,
        )
      return ui.el(
        "section",
        { class: "card telemetry" },
        ui.el(
          "div",
          { class: "card-header" },
          ui.el(
            "h2",
            {},
            "Telemetry",
            ui.el("span", { class: "slash" }, "/"),
            ui.el("span", { class: "muted" }, vehicle[props.id].name),
          ),
          metric.render(
            {
              value: selected,
              onValueChange: (next) =>
                Effect.forEach(Option.toArray(Option.fromNullOr(next)), (value) =>
                  ui.state.update((state) => ({ ...state, selected: value })),
                ),
            },
            () =>
              SegmentedControl.Root(
                ui,
                metric,
                { attrs: { class: "metric-switch", "aria-label": "Metric" } },
                item("signal"),
                item("latency"),
                item("rate"),
              ),
          ),
        ),
        ui.el(
          "div",
          { class: "reading" },
          ui.el("strong", { "data-reading": selected }, last[selected]),
          ui.el("span", {}, series[selected].unit),
          ui.el("span", { class: "battery" }, icon(ui, "bolt", 14), last.battery, "% battery"),
        ),
        graph(ui, samples, selected, `${controlId}-plot-fill`),
      )
    },
  )
