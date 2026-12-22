import { Boolean as Bool, Record } from "effect"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { vehicle } from "./data"
import { icon } from "./graphics"
import { ids, OrbitLive, type Sample, type SatelliteId } from "./live"

const craft = (ui: Page.TemplateUI, id: SatelliteId) => {
  const panel = (x: number) =>
    ui.svg(
      "g",
      { transform: "translate(" + x + " 0)" },
      ui.svg("rect", {
        x: 0,
        y: 13,
        width: 15,
        height: 13,
        rx: 1.4,
        fill: "currentColor",
        "fill-opacity": 0.36,
        stroke: "currentColor",
      }),
      ui.svg("path", { d: "M5 13v13m5-13v13M0 19.5h15", stroke: "currentColor", "stroke-width": 0.6 }),
    )
  return ui.svg(
    "svg",
    { viewBox: "0 0 50 42", width: 46, height: 40, style: "color:" + vehicle[id].color, "aria-hidden": true },
    ui.svg(
      "g",
      { transform: "rotate(" + [-34, -20, 32, -39, 26, -28][ids.indexOf(id)] + " 25 21)" },
      ui.svg("path", { d: "M12 19h26M25 5v29", stroke: "#798298", "stroke-width": 2 }),
      panel(1),
      panel(34),
      ui.svg("path", { d: "M19 12h11l2 5v9l-4 3h-8l-2-4v-9z", fill: "#dae0ec" }),
      ui.svg("path", { d: "M19 12h11l-2 5H18zM18 25h14l-4 4h-8z", fill: "#a5acc2" }),
      ui.svg("path", { d: "M28 17l2-5 2 5v9l-4 3z", fill: "#707995" }),
      ui.svg("path", { d: "M20 20h6v4h-6z", fill: "currentColor" }),
      ui.svg("path", { d: "M19 7q6 8 12 0z", fill: "#d5dcf0" }),
    ),
  )
}

const SatelliteRow = Page.component(
  { name: "SatelliteRow", state: () => false },
  (
    props: { id: SatelliteId; href: string; current: boolean; sample: Sample; star: ReturnType<typeof Button.local> },
    _,
    ui,
  ) => {
    const sat = vehicle[props.id]
    const saved = ui.state.value
    return ui.el(
      "li",
      { class: "sat-row", "data-active": String(props.current), "data-id": props.id },
      ui.el(
        "a",
        { href: props.href, "data-router-link": props.id, "aria-current": props.current ? "true" : undefined },
        craft(ui, props.id),
        ui.el(
          "span",
          { class: "sat-meta" },
          ui.el("strong", {}, sat.name),
          ui.el("small", {}, sat.agency, " · ", sat.altitude, " km"),
        ),
        ui.el(
          "span",
          { class: "sat-signal", "data-status": props.sample.status },
          icon(ui, "signal", 17),
          props.sample.signal,
          " dBm",
        ),
      ),
      props.star.render({}, () =>
        Button.Root(
          ui,
          props.star,
          {
            attrs: {
              class: "star-btn",
              "aria-pressed": String(saved),
              title: "Highlight " + sat.name,
              "aria-label": "Highlight " + sat.name,
              on: { click: () => ui.state.update(Bool.not) },
            },
          },
          icon(ui, "star", 16),
        ),
      ),
    )
  },
)

export const Fleet = Page.component(
  {
    name: "Constellation",
    // The rows are keyed by satellite, so the list owns one star button per satellite.
    state: () => ({
      sorted: false,
      sort: Button.local({ id: "fleet-sort" }),
      stars: Record.map(vehicle, (_, id) => Button.local({ id: "fleet-star-" + id })),
    }),
    uses: { live: OrbitLive },
    follows: ({ live }) => ({ history: live.history }),
  },
  (props: { selected: SatelliteId; href: (sat: SatelliteId) => string }, _, ui, { history }) => {
    const { sorted: bySignal, sort, stars } = ui.state.value
    const rows = ids.map((id) => ({ id, sample: history[id][history[id].length - 1] }))
    const sorted = Bool.match(bySignal, {
      onTrue: () => rows.toSorted((a, b) => b.sample.signal - a.sample.signal),
      onFalse: () => rows,
    })
    return ui.el(
      "section",
      { class: "card fleet" },
      ui.el(
        "div",
        { class: "card-header" },
        ui.el("h2", {}, "Satellites", ui.el("span", { class: "count" }, rows.length)),
        sort.render({}, () =>
          Button.Root(
            ui,
            sort,
            {
              attrs: {
                class: "text-btn",
                "aria-label": "Sort by signal",
                "aria-pressed": String(bySignal),
                on: { click: () => ui.state.update((state) => ({ ...state, sorted: !state.sorted })) },
              },
            },
            icon(ui, "sort", 15),
            bySignal ? "Signal" : "Sort",
          ),
        ),
      ),
      ui.el(
        "ul",
        { class: "sat-list" },
        ...sorted.map(({ id, sample }) =>
          SatelliteRow(ui, {
            id,
            key: id,
            current: props.selected === id,
            href: props.href(id),
            sample,
            star: stars[id],
          }),
        ),
      ),
    )
  },
)
