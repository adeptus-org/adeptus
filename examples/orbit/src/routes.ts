import { Effect, Schema } from "effect"
import { Route, Router } from "@adeptus/core"
import { CaseId } from "./regions/cases"
import { Controls } from "./controls"
import { Attitude, Mission, Passes, Scenario, Thermal } from "./data"
import { OrbitLive, SatelliteId } from "./live"
import { sensors } from "./timing/resources"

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
const Run = Schema.optional(Schema.String.check(Schema.isPattern(/^\d{1,8}$/)))
export const streaming = Route.define({
  id: "streaming",
  search: Schema.Struct({
    mode: Schema.optional(Scenario),
    run: Run,
  }),
  load: () => Route.query(Mission, {}),
  resources: ({ search }) => sensors({ mode: search.mode ?? "normal", run: search.run ?? "1" }),
})
export const regions = Route.define({
  id: "regions",
  search: Schema.Struct({
    example: Schema.optional(CaseId),
    order: Schema.optional(Schema.Literals(["parent", "child", "fault"])),
    run: Run,
  }),
  load: () => Route.query(Mission, {}),
  resources: ({ search }) => {
    const mode = ({ parent: "normal", child: "reverse", fault: "fault" } as const)[search.order ?? "child"]
    const args = { mode, run: "r" + (search.run ?? "1") }
    return { mission: Route.query(Attitude, args), reading: Route.query(Thermal, args) }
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
        { path: "regiones", route: regions },
        { path: "cache", route: cacheLab },
      ],
    },
  ]),
) {}
