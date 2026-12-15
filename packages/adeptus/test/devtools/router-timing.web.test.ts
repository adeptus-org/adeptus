// @vitest-environment happy-dom
import { Context, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Journal, NavigationId, Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import * as Cache from "../../src/cache"
import type { ServerPayload } from "../../src/core/ServerPayload"
import { RouterInspector } from "../../src/core/inspector/Inspector"
import { measurements } from "../../src/core/inspector/Measurements"
import * as RouterTiming from "../../src/core/inspector/RouterTiming"
import { RouterEvent } from "../../src/core/journal/Event"
import { RouterJournal } from "../../src/core/journal/Journal"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { layerMemory, testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

const inspector = RouterInspector.of({
  enabled: true,
  measurements,
  attach: () => Effect.void,
  attachPainter: () => Effect.void,
})

const capture = (events: Array<RouterEvent>) =>
  Layer.merge(
    Layer.succeed(RouterInspector, inspector),
    Layer.succeed(RouterJournal, {
      enabled: true,
      record: (event) => {
        events.push(event)
      },
    }),
  )

it("reports one producer per shared resource attempt, including a forced retry, without arguments or answers", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const events: Array<RouterEvent> = []
      let calls = 0
      const note = Query.define("test/timing/note", {
        args: { id: Schema.String },
        success: Schema.String,
        error: Schema.String,
        staleTime: "1 minute",
        fetch: () =>
          Effect.suspend(() => (++calls === 1 ? Effect.fail("private failure") : Effect.succeed("private result"))),
      })
      const args = { id: "private key" }
      const route = Route.define({
        id: "page",
        load: () => Effect.void,
        resources: () => ({ a: Route.query(note, args), b: Route.query(note, args) }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) }).pipe(
        Effect.provide(capture(events)),
      )
      yield* router.firstScreen
      yield* TestClock.adjust(1)
      yield* router.retryResource(note.keyOf(args)!)
      yield* TestClock.adjust(1)
      const reads = events.filter((e) => e._tag === "ResourceReadRecorded")
      expect(calls).toBe(2)
      expect(reads.filter((e) => e.source === "network")).toMatchObject([
        { outcome: "failure", forced: false, seq: 0 },
        { outcome: "success", forced: true, seq: 0 },
      ])
      expect(JSON.stringify(reads)).not.toContain("private")
      for (const read of reads) expect(Schema.decodeUnknownSync(RouterEvent)(read)).toEqual(read)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(Navigation.layerMemory("https://test/"), layerMemory, headless)),
      Effect.provide(TestClock.layer()),
    ),
  ))

it("separates fiber scheduling from measured work using the effect clock, including failure", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const events: Array<RouterEvent> = []
      const timing = yield* RouterTiming.make.pipe(Effect.provide(capture(events)))
      const child = timing.scheduled(
        Effect.andThen(TestClock.adjust(4), Effect.fail("unavailable")),
        "views-queue",
        "views-prepare",
        NavigationId.make(3),
        "page",
      )
      yield* TestClock.adjust(9)
      const fiberId = yield* Effect.fiberId
      expect(yield* Effect.flip(child)).toBe("unavailable")
      const common = { _tag: "RouterPhaseRecorded", seq: 0, navigation: 3, label: "page", fiberId }
      expect(events).toMatchObject([
        { ...common, phase: "views-queue", millis: 9 },
        { ...common, phase: "views-prepare", millis: 4 },
      ])
      expect(events[1]?.at).toBe((events[0]?.at ?? 0) + 4)
      expect(events[1]?.traceId).toBeTruthy()
      expect(events[1]?.spanId).toBeTruthy()
      for (const event of events) expect(Schema.decodeUnknownSync(RouterEvent)(event)).toEqual(event)
    }).pipe(Effect.provide(TestClock.layer())),
  ))

it("leaves work untouched without both a journal and an active inspector", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const journalOnly = yield* RouterTiming.make.pipe(
        Effect.provideService(RouterJournal, { enabled: true, record: () => {} }),
      )
      const inspectorOnly = yield* RouterTiming.make.pipe(Effect.provideService(RouterInspector, inspector))
      const work = Effect.succeed(42)
      for (const timing of [journalOnly, inspectorOnly]) {
        expect(timing.measure(work, "screen-prepare")).toBe(work)
        expect(timing.scheduled(work, "session-queue", "session-sync")).toBe(work)
      }
    }),
  ))

const otherSession = JSON.stringify({
  render: "first",
  identity: "other",
  href: "/",
  status: 200,
  screen: "Ready",
  routeId: "home",
  rendered: true,
  entries: [],
  pending: [],
} satisfies ServerPayload)
const shipped = `<script type="application/json" id="router-state">${otherSession}</script>`

it.each([
  { options: {}, html: "", reasons: [] },
  { options: { hydrate: false }, html: "", reasons: [] },
  { options: { hydrate: false }, html: shipped, reasons: [] },
  { options: { hydrate: true }, html: "", reasons: ["no-payload"] },
  { options: { hydrate: "custom-state" }, html: shipped, reasons: ["no-payload"] },
  { options: { hydrate: true }, html: shipped, reasons: ["session-mismatch"] },
])("records a hydration decision only when requested with $options (case %#)", ({ options, html, reasons }) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const home = Route.define({ id: "home" })
        const app = WebRouter.define({
          router: routerOf([{ path: "/", route: home }]),
          pages: { home: { views: { ready: Page.template(home, (_, ui) => ui.el("p", {}, "Home")) } } },
        })
        document.body.innerHTML = `<main></main>${html}`
        const events: Array<RouterEvent> = []
        yield* Layer.build(
          WebRouter.layer(app, { root: "main", ...options }).pipe(
            Layer.provide(WebRouter.platform({ navigation: Navigation.layerMemory("https://app.test/") })),
            Layer.provide(Layer.merge(headless, capture(events))),
          ),
        )
        const decisions = events.filter((e) => e._tag === "HydrationDecided")
        expect(decisions.map((e) => e.reason)).toEqual(reasons)
        expect(decisions.every((e) => !e.adopted)).toBe(true)
      }),
    ),
  ),
)

it("attributes SSR startup and the next cached navigation without changing the router journal sequence", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const city = Query.define("test/timing/city", { success: Schema.String, fetch: () => Effect.succeed("Zurich") })
        const route = Route.define({
          id: "weather",
          search: Schema.Struct({ tab: Schema.optionalKey(Schema.String) }),
          query: () => Route.query(city, {}),
        })
        const app = WebRouter.define({
          router: routerOf([{ path: "/", route }]),
          pages: { weather: { views: { ready: Page.template(route, (page, ui) => ui.el("p", {}, page.data)) } } },
        })
        const handle = served(
          ServerRouter.handler(app, { cache: testCache }),
          DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>"),
        )
        const response = yield* Effect.provide(handle(new Request("https://app.test/")), headless)
        const html = yield* Effect.promise(() => response.text())
        const parsed = new DOMParser().parseFromString(html, "text/html")
        document.body.innerHTML = parsed.body.innerHTML
        const events: Array<RouterEvent> = []
        const runtime = yield* Layer.build(
          WebRouter.layer(app, { root: "main", hydrate: true }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Cache.memory, navigation: Navigation.layerMemory("https://app.test/") }),
            ),
            Layer.provide(Layer.merge(headless, capture(events))),
          ),
        )
        const router = Context.get(runtime, app.router)
        yield* router.firstScreen
        yield* router.navigate("/?tab=daily")
        const phases = events.filter((e) => e._tag === "RouterPhaseRecorded")
        expect(phases.slice(0, 2).map((e) => e.phase)).toEqual(["ssr-seed", "first-screen-check"])
        expect(phases.some((e) => e.navigation === 1 && e.phase === "resources-start")).toBe(true)
        for (const navigation of [1, 2]) {
          const current = phases.filter((e) => e.navigation === navigation)
          for (const label of ["page", "layouts"]) {
            const views = current.filter((e) => e.label === label)
            expect(views.map((e) => e.phase)).toEqual(["views-queue", "views-prepare"])
            expect(views[0]?.fiberId).toBe(views[1]?.fiberId)
          }
          expect(current.filter((e) => e.phase.startsWith("screen-")).map((e) => e.phase)).toEqual([
            "screen-prepare",
            "screen-publish",
            "screen-sync",
          ])
        }
        expect(
          phases
            .filter(
              (e) => e.phase.startsWith("session-") || e.phase === "inspector-attach" || e.phase === "hydration-check",
            )
            .map((e) => e.phase),
        ).toEqual(["session-queue", "session-sync", "inspector-attach", "hydration-check"])
        const hydration = events.findIndex((e) => e._tag === "HydrationDecided" && e.adopted)
        expect(hydration).toBeGreaterThan(0)
        const startup = Journal.causalChain(events, events[hydration]!)
        expect(startup).toContain(phases[0])
        expect(startup).toContainEqual(expect.objectContaining({ _tag: "NavigationStarted", navigation: 1 }))
        expect(startup).toContainEqual(expect.objectContaining({ _tag: "RenderPhaseRecorded", plan: "adopt" }))
        expect(startup).not.toContainEqual(expect.objectContaining({ _tag: "NavigationStarted", navigation: 2 }))
        expect(events.findIndex((e) => e._tag === "RenderPhaseRecorded" && e.plan === "adopt")).toBeGreaterThan(
          hydration,
        )
        expect(phases.every((e) => e.seq === 0 && e.millis >= 0)).toBe(true)
        const sequence = events.filter((e) => e.origin !== "server" && e.seq > 0).map((e) => e.seq)
        expect(sequence).toEqual(sequence.map((_, index) => index + 1))
      }),
    ),
  ))
