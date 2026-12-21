import { Effect, Option, Schema } from "effect"
import { Attitude } from "../data"
import { Page, RouterStatus } from "@adeptus/core/web"
import { Sensor, TraceReport, type TraceRead } from "./model"

interface RequestSpan {
  readonly sensor: Sensor
  readonly start: number
  readonly end: number
}
export interface Sample {
  readonly kind: "SSR" | "CSR" | "Navigation" | "Start"
  readonly documentEnd?: number
  readonly origin: "pending" | "missing" | "done"
  readonly reads: readonly TraceRead[]
  readonly network: readonly RequestSpan[]
  readonly dom: Partial<Record<Sensor, number>>
  readonly patches: Partial<Record<Sensor, number>>
}
export const empty = (): Sample => ({ kind: "Start", origin: "pending", reads: [], network: [], dom: {}, patches: {} })

// Capture completions before Vite's module requests fill the Resource Timing buffer.
// Only remember sensor names and local monotonic times. Never wrap fetch.
const network: (RequestSpan & { readonly run: string })[] = []
const updates = new EventTarget()
const isSensor = Schema.is(Sensor)
const decodeArgs = Schema.decodeUnknownOption(Schema.fromJsonString(Attitude.args))
let first = true
let intent: { url: string; at: number } | undefined

export function watchReads() {
  first = location.pathname === "/streaming"
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (!entry.name.includes("/lab-api/")) continue
      const url = new URL(entry.name)
      const sensor = url.pathname.slice("/lab-api/".length)
      if (url.origin !== location.origin || !isSensor(sensor)) continue
      const args = decodeArgs(url.searchParams.get("args"))
      if (Option.isNone(args)) continue
      network.push({
        run: args.value.mode + "-" + args.value.run,
        sensor,
        start: entry.startTime,
        end: entry.startTime + entry.duration,
      })
      if (network.length > 32) network.shift()
      updates.dispatchEvent(new Event("read"))
    }
  })
  observer.observe({ type: "resource" })
  return () => {
    observer.disconnect()
    network.length = 0
  }
}

// Whatever starts a navigation (a link, Back, the inspector), the router reports it
// pending before it commits. Keep the first timestamp while it targets the same URL.
export const watchNavigations = Page.ref<HTMLElement>()((_element, tools) =>
  Effect.gen(function* () {
    const status = yield* RouterStatus
    tools.follow(status.navigation, (navigation) => {
      if (navigation._tag === "Idle") return
      const url = new URL(navigation.href, location.href).href
      if (intent?.url !== url) intent = { url, at: performance.now() }
    })
  }),
)

const arrival = (run: string, sensor: Sensor) => "orbit:arrival:" + run + ":" + sensor
// A sensor's result or error card marks when it first appears in the document.
export const markArrival = Page.ref<HTMLElement, { readonly run: string; readonly sensor: Sensor }>()(
  (_element, { run, sensor }) => Effect.sync(() => void performance.mark(arrival(run, sensor))),
)

class TraceUnavailable extends Schema.TaggedError<TraceUnavailable>()("TraceUnavailable", {}) {}
const report = (id: string) =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch("/lab-api/trace/" + encodeURIComponent(id), { cache: "no-store", signal })
      if (!response.ok) throw new TraceUnavailable()
      const body: unknown = await response.json()
      return body
    },
    catch: () => new TraceUnavailable(),
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(TraceReport)))

// The server names a streamed document's trace in its Server-Timing header.
const traceId = () => {
  const doc = performance.getEntriesByType("navigation")[0]
  return doc instanceof PerformanceNavigationTiming
    ? doc.serverTiming.find((entry) => entry.name === "orbit-trace")?.description
    : undefined
}
const mark = (name: string) => performance.getEntriesByName(name, "mark")[0]?.startTime
const domReady = Effect.callback<void>((resume) => {
  const done = () => resume(Effect.void)
  if (document.readyState !== "loading") return done()
  document.addEventListener("DOMContentLoaded", done, { once: true })
  return Effect.sync(() => document.removeEventListener("DOMContentLoaded", done))
})

type Capture = { readonly run: string; readonly show: Page.LocalState<Sample>["set"] }
export const timeRegions = Page.ref<HTMLElement, Capture>()((_panel, { show, run }, _tools, signal) =>
  Effect.gen(function* () {
    const initial = first
    first = false
    const id = initial && traceId()
    const start = initial ? 0 : intent?.url === location.href ? intent.at : performance.now()
    intent = undefined
    const kind = initial ? (id ? "SSR" : "CSR") : "Navigation"
    const delta = (n: number) => Math.max(0, Math.round(n - start))
    const arrived = (sensor: Sensor) =>
      performance.getEntriesByName(arrival(run, sensor), "mark").find((entry) => entry.startTime >= start)?.startTime
    let sample: Sample = { ...empty(), kind, origin: id ? "pending" : "done" }
    const publish = (fields: Partial<Sample>) => {
      if (signal.aborted) return
      sample = { ...sample, ...fields }
      Effect.runSync(show(sample))
    }
    const observe = () => {
      const dom = { ...sample.dom }
      const patches = { ...sample.patches }
      for (const sensor of Sensor.literals) {
        if (id) {
          const patch = mark("orbit:patch:" + sensor)
          if (patch !== undefined) patches[sensor] = delta(patch)
        }
        const at = arrived(sensor)
        if (at !== undefined) dom[sensor] ??= delta((id && mark("orbit:dom:" + sensor)) || at)
      }
      publish({
        dom,
        patches,
        network: network
          .filter((item) => item.run === run && item.start >= start)
          .map((item) => ({
            sensor: item.sensor,
            start: delta(item.start),
            end: delta(item.end),
          })),
      })
    }
    const observer = new PerformanceObserver((list) => {
      if (list.getEntries().some((entry) => entry.name.startsWith("orbit:arrival:" + run + ":"))) observe()
    })
    observer.observe({ type: "mark" })
    updates.addEventListener("read", observe, { signal })
    yield* Effect.addFinalizer(() => Effect.sync(() => observer.disconnect()))
    observe()
    if (id)
      yield* Effect.andThen(domReady, report(id)).pipe(
        Effect.match({
          onFailure: () => publish({ origin: "missing" }),
          onSuccess: ({ reads }) => {
            observe()
            const doc = performance.getEntriesByType("navigation")[0]
            const documentEnd =
              doc instanceof PerformanceNavigationTiming && doc.responseEnd > 0 ? delta(doc.responseEnd) : undefined
            publish({ origin: "done", reads, documentEnd })
          },
        }),
        Effect.forkScoped,
      )
  }),
)
