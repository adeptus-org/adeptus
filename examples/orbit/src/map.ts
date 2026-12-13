import { Boolean as Bool, Effect, Option, Schema } from "effect"
import { Page } from "effect-router/web"
import { Switch } from "effect-router-ui"
import { Controls } from "./controls"
import { vehicle } from "./data"
import type { Globe } from "./globe"
import { icon, type Icon } from "./graphics"
import { SatelliteId } from "./live/protocol"
import { monitor } from "./routes"

// The canvas is an imperative resource. Keep its camera across selections.
// Only commit affects a mounted scene, abandoned draws leave it alone.
const scenes = new WeakMap<HTMLCanvasElement, Globe>()
const scene = Page.ref<HTMLCanvasElement>()((canvas, tools) =>
  Effect.gen(function* () {
    const { mountGlobe } = yield* Effect.promise(() => import("./globe"))
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const globe = mountGlobe(canvas, {
          vehicles: vehicle,
          selected: Schema.decodeUnknownSync(SatelliteId)(canvas.dataset.sat),
          paths: canvas.dataset.paths === "on",
          paused: canvas.dataset.motion === "off",
          onSelect: (sat) => tools.navigate(tools.href(monitor, { search: { sat } })),
        })
        scenes.set(canvas, globe)
        return globe
      }),
      (globe) =>
        Effect.sync(() => {
          scenes.delete(canvas)
          globe.destroy()
        }),
    )
  }),
)
const canvasOf = (event: Event) =>
  Option.fromNullishOr(
    event.currentTarget instanceof Element
      ? event.currentTarget.closest(".planet")?.querySelector("canvas")
      : undefined,
  )
const operate = (run: (globe: Globe) => void) => (event: Event) =>
  Option.map(
    Option.flatMapNullishOr(canvasOf(event), (canvas) => scenes.get(canvas)),
    run,
  )

export const MapPanel = Page.component(
  {
    name: "OrbitalMap",
    uses: { controls: Controls },
    state: () => ({ paths: true, paused: false, expanded: false }),
  },
  (props: { id: SatelliteId; orbit: number }, { controls: { tracks } }, ui) => {
    const { paused, paths, expanded } = ui.state.value
    const platform = vehicle[props.id]
    const toggle = () => ui.state.update((model) => ({ ...model, expanded: !model.expanded }))
    const button = (label: string, name: Icon, click: (event: MouseEvent) => void | Effect.Effect<void>) =>
      ui.el(
        "button",
        { type: "button", class: "map-button", "aria-label": label, title: label, on: { click } },
        icon(ui, name, 18),
      )
    const field = (label: string, value: string) => ui.el("div", {}, ui.el("dt", {}, label), ui.el("dd", {}, value))
    return ui.el(
      "section",
      {
        class: expanded ? "card planet expanded" : "card planet",
        "aria-label": "Globo interactivo",
        on: {
          keydown: (e) =>
            Effect.when(
              ui.state.update((v) => ({ ...v, expanded: false })),
              Effect.succeed(e.key === "Escape"),
            ).pipe(Effect.asVoid),
        },
      },
      ui.el("canvas", {
        "aria-label":
          "Trayectorias simuladas de seis satélites. Arrastra para rotar o selecciona un satélite en la lista.",
        "data-sat": props.id,
        "data-motion": paused ? "off" : "on",
        "data-paths": paths ? "on" : "off",
        ref: {
          ...scene(),
          commit: (canvas) => {
            const globe = scenes.get(canvas)
            globe?.select(props.id)
            globe?.paths(paths)
            globe?.pause(paused)
          },
        },
      }),
      ui.el(
        "div",
        { class: "map-label" },
        ui.el("span", { class: "map-code" }, "ÓRBITA #", props.orbit),
        ui.el("h2", { class: "map-name" }, platform.name),
        ui.el("p", {}, platform.agency, " · LEO"),
      ),
      ui.el(
        "div",
        { class: "map-upper" },
        button(expanded ? "Cerrar mapa" : "Ampliar mapa", expanded ? "close" : "expand", toggle),
      ),
      ui.el(
        "div",
        { class: "map-toolbox" },
        button("Acercar", "plus", (e) => {
          operate((g) => g.zoom(1.18))(e)
        }),
        button("Alejar", "minus", (e) => {
          operate((g) => g.zoom(1 / 1.18))(e)
        }),
        button("Centrar Tierra", "center", (e) => {
          operate((g) => g.reset())(e)
        }),
      ),
      ui.el(
        "dl",
        { class: "orbit-facts" },
        field("Altitud", platform.altitude + " km"),
        field("Velocidad", platform.speed.toFixed(2) + " km/s"),
        field("Inclinación", platform.inclination + "°"),
      ),
      ui.el(
        "div",
        { class: "map-actions" },
        tracks.render(
          {
            checked: paths,
            onCheckedChange: (show) => Effect.runSync(ui.state.update((v) => ({ ...v, paths: show }))),
          },
          () =>
            Switch.Root(
              ui,
              tracks,
              { attrs: { class: "tracks", "aria-label": "Trayectorias" } },
              Switch.Thumb(ui, tracks, { attrs: { class: "tracks-knob" } }),
            ),
        ),
        ui.el("span", {}, "Trayectorias"),
        button(paused ? "Animar órbitas" : "Detener órbitas", paused ? "play" : "pause", () =>
          ui.state.update((v) => ({ ...v, paused: Bool.not(v.paused) })),
        ),
      ),
    )
  },
)
