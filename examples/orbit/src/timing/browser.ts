import { Effect, Option, Schema } from "effect"
import { Attitude } from "../data"
import { Page } from "@adeptus/core/web"
import { Sensor, TraceReport, type TraceRead } from "./model"

interface RequestSpan {
  readonly sensor: Sensor
  readonly start: number
  readonly end: number
}
export interface Sample {
  readonly kind: "SSR" | "CSR" | "Navegación" | "Inicio"
  readonly documentEnd?: number
  readonly origin: "pending" | "missing" | "done"
  readonly reads: readonly TraceRead[]
  readonly network: readonly RequestSpan[]
  readonly dom: Partial<Record<Sensor, number>>
  readonly patches: Partial<Record<Sensor, number>>
}
export const empty = (): Sample => ({ kind: "Inicio", origin: "pending", reads: [], network: [], dom: {}, patches: {} })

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
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  document.addEventListener(
    "click",
    (event) => {
      const anchor = event.target instanceof Element && event.target.closest("a")
      if (anchor && anchor.pathname === "/streaming" && !event.metaKey && !event.ctrlKey) {
        intent = { url: anchor.href, at: performance.now() }
      }
    },
    options,
  )
  window.addEventListener(
    "popstate",
    () => {
      intent = { url: location.href, at: performance.now() }
    },
    options,
  )
  // A navigation from the inspector need not have a click. Preserve the first
  // timestamp if a subsequent history commit targets the same URL.
  window.navigation?.addEventListener(
    "navigate",
    ({ destination }) => {
      if (destination.url && intent?.url !== destination.url) intent = { url: destination.url, at: performance.now() }
    },
    options,
  )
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
    controller.abort()
    network.length = 0
  }
}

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

const mark = (name: string) => performance.getEntriesByName(name, "mark")[0]?.startTime
const domReady = Effect.callback<void>((resume) => {
  const done = () => resume(Effect.void)
  if (document.readyState !== "loading") return done()
  document.addEventListener("DOMContentLoaded", done, { once: true })
  return Effect.sync(() => document.removeEventListener("DOMContentLoaded", done))
})

type Capture = { readonly run: string; readonly show: Page.LocalState<Sample>["set"] }
export const timeRegions = Page.ref<HTMLElement, Capture>()((panel, { show, run }, _tools, signal) =>
  Effect.gen(function* () {
    const initial = first
    first = false
    const id = initial && document.querySelector<HTMLMetaElement>('meta[name="orbit-trace"]')?.content
    const start = initial ? 0 : intent?.url === location.href ? intent.at : performance.now()
    intent = undefined
    const kind = initial ? (id ? "SSR" : "CSR") : "Navegación"
    const delta = (n: number) => Math.max(0, Math.round(n - start))
    const host = panel.closest("[data-experiment]")?.querySelector(".packet-row")
    if (!host) return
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
        const card = host.querySelector('[data-sensor="' + sensor + '"]')
        if (card && card.getAttribute("data-packet") !== "loading") {
          dom[sensor] ??= delta((id && mark("orbit:dom:" + sensor)) || performance.now())
        }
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
    const observer = new MutationObserver(observe)
    observer.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-packet"] })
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
