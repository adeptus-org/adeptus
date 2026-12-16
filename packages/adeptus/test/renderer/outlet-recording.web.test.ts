// @vitest-environment happy-dom
import { Clock, Context, Deferred, Effect, Layer, MutableRef, Schema, Result } from "effect"
import { expect, it } from "@effect/vitest"
import { Journal, MatchId, Query, Route, ScreenId, Session } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { RouterEvent } from "../../src/core/journal/Event"
import { RouterJournal } from "../../src/core/journal/Journal"
import type { State } from "../../src/core/router/screen/State"
import * as ScreenOverrides from "../../src/dom/outlet/ScreenOverrides"
import { scopedInspection } from "../../src/dom/Inspection"
import { recording } from "../../src/dom/outlet/OutletRecording"
import { ScreenInspection } from "../../src/dom/outlet/ScreenInspection"
import { Page, WebRouter } from "../../src/web"
import { testCache } from "../support/defaults"
import { routerOf, routerIn } from "../support/router"

type Draw = Extract<RouterEvent, { readonly _tag: "RenderPhaseRecorded" }>

const collectDraws = (events: Array<Draw>): RouterJournal => ({
  enabled: true,
  record(event) {
    if (event._tag === "RenderPhaseRecorded" && event.phase === "dom-patch") events.push(event)
  },
})

it.live("names the page and layout resources that arrived and counts only template bindings changed by that draw", () =>
  Effect.gen(function* () {
    const root = document.createElement("main")
    const airGate = yield* Deferred.make<string>()
    const summaryGate = yield* Deferred.make<string>()
    const air = Query.define("test/recording/air", { success: Schema.String, fetch: () => Deferred.await(airGate) })
    const summary = Query.define("test/recording/summary", {
      success: Schema.String,
      fetch: () => Deferred.await(summaryGate),
    })
    const shell = Route.define({
      id: "shell",
      load: () => Effect.succeed("shell"),
      resources: () => ({ summary: Route.query(summary, {}) }),
    })
    const city = Route.define({
      id: "city",
      load: () => Effect.succeed("private data"),
      resources: () => ({ air: Route.query(air, {}) }),
      actions: ({ action }) => ({ refresh: action({ run: () => Effect.void }) }),
    })
    const other = Route.define({ id: "other", load: () => Effect.void })
    const bind = Page.ref<HTMLButtonElement, string>()(() => Effect.void)
    const layout = Page.template(shell, (page, ui) =>
      ui.el(
        "div",
        {},
        ui.stream(page.resources.summary, { loading: () => "…", ready: () => "summary", error: () => "error" }),
        ui.el("main", { "data-router-outlet": "" }),
      ),
    )
    const view = Page.template(city, (page, ui) => {
      const button = (capture: string) => ui.el("button", { ref: bind(capture), on: { click: () => {} } }, "Air")
      return ui.el(
        "article",
        {},
        ui.stream(page.resources.air, {
          loading: () => button("waiting"),
          ready: button,
          error: () => "error",
        }),
      )
    })
    const app = WebRouter.define({
      router: routerOf([
        { path: "/", layout: shell, children: [{ path: "city", route: city }] },
        { path: "/other", route: other },
      ]),
      pages: {
        shell: { views: { ready: layout } },
        city: { views: { ready: view } },
        other: { views: { ready: Page.template(other, (_, ui) => ui.el("div", {}, "other")) } },
      },
    })
    const events: Array<Draw> = []
    const inspector = Layer.effectContext(
      Effect.map(scopedInspection, (session) =>
        Context.add(ScreenOverrides.context(session), RouterJournal, collectDraws(events)),
      ),
    )
    const runtime = yield* Layer.build(
      WebRouter.layer(app, { root }).pipe(
        Layer.provide(WebRouter.platform({ navigation: Navigation.layerMemory("https://app.test/city") })),
        Layer.provide(Layer.merge(Session.anonymous, inspector)),
      ),
    )
    const router = routerIn(runtime, app.router)
    yield* router.firstScreen
    const button = root.querySelector("button")
    expect(button).not.toBeNull()
    yield* Deferred.succeed(airGate, "private air")
    yield* Effect.promise(() =>
      expect
        .poll(() => events.find((e) => e.cause?.includes("resource air:")))
        .toMatchObject({
          plan: "update",
          cause: "resource air: Loading → Ready",
          listenerChanges: 2,
          refChanges: 2,
        }),
    )
    expect(root.querySelector("button")).toBe(button)
    yield* Deferred.succeed(summaryGate, "private summary")
    yield* Effect.promise(() =>
      expect
        .poll(() => events.find((e) => e.cause?.includes("resource summary:")))
        .toMatchObject({
          plan: "update",
          cause: "layout shell resource summary: Loading → Ready",
          listenerChanges: 0,
          refChanges: 0,
        }),
    )
    const form = new FormData()
    form.set("intent", "refresh")
    form.set("token", "private token")
    yield* router.submit("/city", form)
    expect(events.some((e) => e.cause === "actions")).toBe(true)
    yield* router.navigate("/other")
    expect(events).toContainEqual(
      expect.objectContaining({
        label: "other",
        plan: "mount",
        listenerChanges: 1,
        refChanges: 1,
      }),
    )
    expect(events.map((e) => e.cause)).toContain("navigation pending")
    expect(JSON.stringify(events)).not.toContain("private")
  }),
)

const initial = {
  screen: {
    _tag: "Ready",
    routeId: "city",
    screenId: ScreenId.make(1),
    matchId: MatchId.make(1),
    href: "/city?token=private",
    key: Store.DataKey.make("private key"),
    data: "private data",
    params: {},
    search: { token: "private" },
    layouts: [],
    resources: { air: { _tag: "Loading" }, extended: { _tag: "Loading" } },
  },
  actions: {},
  runs: [],
  pending: null,
  origin: null,
  linkFailure: null,
  source: "network",
} satisfies State
const updated: State = {
  ...initial,
  screen: {
    ...initial.screen,
    data: "private value",
    search: { token: "private change" },
    resources: { air: { _tag: "Ready", value: "private air" }, extended: { _tag: "Ready", value: "private extended" } },
  },
}

it.effect("keeps simultaneous changes private and compares each outlet against its own last draw", () =>
  Effect.gen(function* () {
    const events: Array<Draw> = []
    const inspector = Context.get(ScreenOverrides.context(yield* scopedInspection), ScreenInspection)
    if (!inspector) return yield* Effect.die("expected screen inspector")
    const clock = yield* Clock.Clock
    const attach = () => {
      const outlet = document.createElement("main")
      const metrics = inspector.attach(
        outlet,
        () => initial.screen,
        () => {},
      )
      return recording(outlet, collectDraws(events), clock, metrics)
    }
    const primary = attach()
    const secondary = attach()
    primary(initial, () => Result.succeed("mount" as const))
    secondary(updated, () => Result.succeed("mount" as const))
    primary(updated, () => Result.succeed("update" as const))
    expect(events.map((event) => event.cause)).toEqual([
      "initial screen Ready",
      "initial screen Ready",
      "data · search · resource air: Loading → Ready · resource extended: Loading → Ready",
    ])
    expect(JSON.stringify(events)).not.toContain("private")
  }),
)

it.effect("measures synchronous DOM work with the injected monotonic clock to a tenth of a millisecond", () =>
  Effect.gen(function* () {
    const events: Array<Draw> = []
    const time = MutableRef.make(0n)
    const nanos = () => MutableRef.get(time)
    const base = yield* Clock.Clock
    const clock = Clock.Clock.of({
      currentTimeMillis: base.currentTimeMillis,
      currentTimeMillisUnsafe: () => base.currentTimeMillisUnsafe(),
      currentTimeNanos: base.currentTimeNanos,
      currentTimeNanosUnsafe: () => base.currentTimeNanosUnsafe(),
      sleep: (duration) => base.sleep(duration),
      monotonicTimeNanosUnsafe: nanos,
      monotonicTimeNanos: Effect.sync(nanos),
    })
    const record = recording(document.createElement("main"), collectDraws(events), clock)
    record(initial, () => {
      MutableRef.set(time, 12_345_678n)
      return Result.succeed("mount" as const)
    })
    expect(events).toMatchObject([{ at: 0, millis: 12.3 }])
  }),
)

it.effect("times and observes both draws without comparing states when only a journal is enabled", () =>
  Effect.gen(function* () {
    const events: Array<Draw> = []
    const outlet = document.createElement("main")
    const record = recording(outlet, collectDraws(events), yield* Clock.Clock)
    record(initial, () => Result.succeed("mount" as const))
    record(updated, () => {
      outlet.setAttribute("data-ready", "")
      return Result.succeed("update" as const)
    })
    expect(events.map((event) => event.mutations)).toEqual([0, 1])
    for (const event of events) {
      expect(event.millis).toBeGreaterThanOrEqual(0)
      expect(event).not.toHaveProperty("cause")
      expect(event).not.toHaveProperty("patches")
      expect(event).not.toHaveProperty("listenerChanges")
      expect(event).not.toHaveProperty("refChanges")
    }
    expect(JSON.stringify(events)).not.toContain("private")
  }),
)

it.live(
  "connects a submit to the published draw through the exact expiration and refresh, including seq:0 samples",
  () =>
    Effect.gen(function* () {
      const root = document.createElement("main")
      const count = Query.tag("outlet-counter")
      let value = 0
      const counter = Route.define({
        id: "counter",
        load: { key: () => "counter", tags: () => [count], run: () => Effect.sync(() => String(value)) },
        actions: ({ action }) => ({
          bump: action({ run: () => Effect.sync(() => ++value), invalidates: () => [count] }),
        }),
      })
      const app = WebRouter.define({
        router: routerOf([{ path: "/", route: counter }]),
        pages: { counter: { views: { ready: Page.template(counter, (page, ui) => ui.el("p", {}, page.data)) } } },
      })
      const events: Array<RouterEvent> = []
      const inspection = Layer.effectContext(
        Effect.map(scopedInspection, (session) =>
          Context.add(ScreenOverrides.context(session), RouterJournal, {
            enabled: true,
            record: (event) => {
              events.push(event)
            },
          }),
        ),
      )
      const runtime = yield* Layer.build(
        WebRouter.layer(app, { root }).pipe(
          Layer.provide(
            WebRouter.platform({ navigation: Navigation.layerMemory("https://app.test/"), cache: testCache }),
          ),
          Layer.provide(Layer.merge(Session.anonymous, inspection)),
        ),
      )
      const router = routerIn(runtime, app.router)
      yield* router.firstScreen
      expect(root.textContent).toBe("0")
      const form = new FormData()
      form.set("intent", "bump")
      yield* router.submit("/", form)
      yield* Effect.promise(() => expect.poll(() => root.textContent).toBe("1"))
      const action = events.find((event) => event._tag === "ActionRun")!
      const draw = events.find((event) => event._tag === "RenderPhaseRecorded" && event.cause === "data")!
      expect(draw).toMatchObject({ seq: 0, phase: "dom-patch", operationId: expect.any(String) })
      const chain = Journal.causalChain(events, draw)
      expect(chain).toContain(action)
      expect(chain).toEqual(Journal.causalChain(events, action))
      expect(chain).toContainEqual(expect.objectContaining({ _tag: "KeysExpired", parentIds: [action.operationId] }))
      expect(chain).toContainEqual(expect.objectContaining({ _tag: "LoaderEnded", operationId: draw.operationId }))
      expect(chain.some((event) => event._tag === "NavigationStarted")).toBe(false)
    }),
)
