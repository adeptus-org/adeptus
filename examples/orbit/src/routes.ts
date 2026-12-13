import { Effect, Schema } from "effect"
import { Route, Router } from "effect-router"
import { Controls } from "./controls"
import { Attitude, Mission, Passes, Scenario, Spectrum, Thermal } from "./data"
import { OrbitLive, SatelliteId } from "./live"

export const shell = Route.define({ id: "orbit-shell", provides: [OrbitLive.layer, Controls.layer] })
export const monitor = Route.define({
  id: "monitor",
  search: Schema.Struct({ sat: Schema.optional(SatelliteId) }),
  // Selection only changes the pass feed. A stable page key keeps the camera and row state.
  load: () => Route.query(Mission, {}),
  persist: true,
  commit: "when-ready",
  resources: ({ search }) => ({ passes: Route.query(Passes, { id: search.sat ?? "aura" }) }),
  actions: ({ action }) => ({
    refresh: action({
      run: () => Effect.void,
      invalidates: ({ search }) => [Route.query(Passes, { id: search.sat ?? "aura" })],
    }),
  }),
})
export const operations = Route.define({ id: "operations" })
export const streaming = Route.define({
  id: "streaming",
  search: Schema.Struct({
    mode: Schema.optional(Scenario),
    run: Schema.optional(Schema.String.check(Schema.isPattern(/^\d{1,8}$/))),
  }),
  load: () => Route.query(Mission, {}),
  resources: ({ search }) => {
    const args = { mode: search.mode ?? "normal", run: search.run ?? "1" }
    return {
      attitude: Route.query(Attitude, args),
      thermal: Route.query(Thermal, args),
      spectrum: Route.query(Spectrum, args),
    }
  },
})
export const cacheLab = Route.define({ id: "cache" })

export class OrbitRouter extends Router.Service<OrbitRouter>()(
  "orbit/Router",
  Route.tree([
    {
      path: "/",
      layout: shell,
      index: monitor,
      children: [
        { path: "operaciones", route: operations },
        { path: "streaming", route: streaming },
        { path: "cache", route: cacheLab },
      ],
    },
  ]),
) {}
