import { Boolean as Bool, Effect, Schema } from "effect"
import { Page } from "@adeptus/core/web"
import { Switch } from "@adeptus/ui"
import { vehicle } from "./data"
import { icon, type Icon } from "./graphics"
import { SatelliteId } from "./live/protocol"
import { monitor } from "./routes"

// Selection changes the scene, not its lifetime. A slow import gets the latest
// committed selection and controls before the first animation frame.
const makeScene = () =>
  Page.elementResource<HTMLCanvasElement>()((canvas, tools) =>
    Effect.gen(function* () {
      const { mountGlobe } = yield* Effect.promise(() => import("./globe"))
      return yield* Effect.acquireRelease(
        Effect.sync(() =>
          mountGlobe(canvas, {
            vehicles: vehicle,
            selected: Schema.decodeUnknownSync(SatelliteId)(canvas.dataset.sat),
            onSelect: (sat) => tools.navigate(tools.href(monitor, { search: { sat } })),
          }),
        ),
        (globe) => Effect.sync(() => globe.destroy()),
      )
    }),
  )

const flag = (enabled: boolean) => Bool.match(enabled, { onTrue: () => "on", onFalse: () => "off" })

export const mapPanel = (controlId: string) =>
  Page.component(
    {
      name: "OrbitalMap",
      state: () => {
        const paths = true
        return {
          scene: makeScene(),
          tracks: Switch.local({ id: controlId, checked: paths }),
          paths,
          paused: false,
          expanded: false,
        }
      },
    },
    (props: { id: SatelliteId; orbit: number }, _, ui) => {
      const { scene, tracks, paused, paths, expanded } = ui.state.value
      const platform = vehicle[props.id]
      const toggle = () => ui.state.update((model) => ({ ...model, expanded: !model.expanded }))
      const button = (label: string, name: Icon, click: () => Effect.Effect<void>) =>
        ui.el(
          "button",
          { type: "button", class: "map-button", "aria-label": label, title: label, on: { click } },
          icon(ui, name, 18),
        )
      const playback = () => ui.state.update((v) => ({ ...v, paused: !v.paused }))
      const field = (label: string, value: string) => ui.el("div", {}, ui.el("dt", {}, label), ui.el("dd", {}, value))
      return ui.el(
        "section",
        {
          class: Bool.match(expanded, { onTrue: () => "card planet expanded", onFalse: () => "card planet" }),
          "aria-label": "Interactive globe",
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
            "Simulated paths of six satellites. Drag to rotate the globe or select a satellite from the list.",
          "data-sat": props.id,
          "data-motion": flag(!paused),
          "data-paths": flag(paths),
          ref: scene.bind((globe) => {
            globe.select(props.id)
            globe.paths(paths)
            globe.pause(paused)
          }),
        }),
        ui.el(
          "div",
          { class: "map-label" },
          ui.el("span", { class: "map-code" }, "ORBIT #", props.orbit),
          ui.el("h2", { class: "map-name" }, platform.name),
          ui.el("p", {}, platform.agency, " · LEO"),
        ),
        ui.el(
          "div",
          { class: "map-upper" },
          Bool.match(expanded, {
            onTrue: () => button("Close map", "close", toggle),
            onFalse: () => button("Expand map", "expand", toggle),
          }),
        ),
        ui.el(
          "div",
          { class: "map-toolbox" },
          button("Zoom in", "plus", () => scene.use((globe) => globe.zoom(1.18))),
          button("Zoom out", "minus", () => scene.use((globe) => globe.zoom(1 / 1.18))),
          button("Center Earth", "center", () => scene.use((globe) => globe.reset())),
        ),
        ui.el(
          "dl",
          { class: "orbit-facts" },
          field("Altitude", platform.altitude + " km"),
          field("Speed", platform.speed.toFixed(2) + " km/s"),
          field("Inclination", platform.inclination + "°"),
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
                { attrs: { class: "tracks", "aria-label": "Orbit paths" } },
                Switch.Thumb(ui, tracks, { attrs: { class: "tracks-knob" } }),
              ),
          ),
          ui.el("span", {}, "Orbit paths"),
          Bool.match(paused, {
            onTrue: () => button("Animate orbits", "play", playback),
            onFalse: () => button("Pause orbits", "pause", playback),
          }),
        ),
      )
    },
  )
