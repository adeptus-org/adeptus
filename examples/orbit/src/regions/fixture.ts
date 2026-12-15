import { Context, Effect, Match, Schema } from "effect"
import { Query, Route } from "@adeptus/core"
import type { ServerProps } from "@adeptus/core/renderer"
import type { ReadyProps } from "@adeptus/core/web"

// An isolated renderer input. We control arrival order without starting a
// second router or putting an invalid template in the active navigation.
const sensor = (name: string, value: string) =>
  Query.define(name, { success: Schema.String, fetch: () => Effect.succeed(value) })
const data = { mission: "Aura", reading: "18.6 °C" }
const mission = sensor("orbit/probe/mission", data.mission)
const reading = sensor("orbit/probe/reading", data.reading)
export const route = Route.define({
  id: "region-probe",
  load: () => Effect.succeed("Orbit"),
  resources: () => ({ mission: Route.query(mission, {}), reading: Route.query(reading, {}) }),
})

export const branches = {
  loading: () => "Waiting…",
  ready: (value: string) => value,
  error: () => "No data",
}
export const Phase = Schema.Literals(["Loading", "Ready"])
export type Phase = typeof Phase.Type
export const state = (name: keyof typeof data, phase: Phase) =>
  Match.value(phase).pipe(
    Match.when("Loading", () => ({ _tag: "Loading" as const })),
    Match.when("Ready", () => ({ _tag: "Ready" as const, value: data[name] })),
    Match.exhaustive,
  )
const url = new URL("https://orbit.test/regions")
export const input = (parent: Phase, child: Phase): ServerProps<ReadyProps<typeof route>> => ({
  url,
  href: () => url.pathname,
  under: { routeId: route.id, href: url.pathname, params: {} },
  services: Context.empty(),
  params: {},
  search: {},
  data: "Orbit",
  routeId: route.id,
  dataKey: route.cacheKey({ params: {}, url }),
  resources: { mission: state("mission", parent), reading: state("reading", child) },
})
