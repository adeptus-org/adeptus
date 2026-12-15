// @vitest-environment happy-dom
import { Context, Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Session } from "../../src"
import * as Navigation from "../../src/navigation"
import { RouterInspector, type RouterPainter } from "../../src/core/inspector/Inspector"
import { inspection as readRouter } from "../../src/core/inspector/Inspection"
import { RouterJournal } from "../../src/core/journal/Journal"
import type { RouterEvent } from "../../src/core/journal/Event"
import * as ScreenOverrides from "../../src/dom/outlet/ScreenOverrides"
import { scopedInspection } from "../../src/dom/Inspection"
import { Page, WebRouter } from "../../src/web"
import * as PastScreen from "../../src/web/PastScreen"
import { routerOf, routerIn } from "../support/router"

it("does not recreate a custom root or expose private fields and active elements in the past", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* Effect.acquireRelease(
          Effect.sync(() => document.body.appendChild(document.createElement("city-outlet"))),
          (element) => Effect.sync(() => element.remove()),
        )
        root.innerHTML =
          '<input type="PASSWORD" value="secret"><input type="hidden" value="token"><city-search></city-search><button autofocus onclick="submit()">Go</button>'
        const history = PastScreen.history(root)
        yield* Effect.addFinalizer(() => Effect.sync(history.close))
        const state = {}
        history.capture(state)
        yield* history.show(state)
        const copy = document.querySelector("[data-adeptus-past]")
        expect(document.querySelectorAll("city-outlet")).toHaveLength(1)
        expect(copy?.querySelector("button")?.textContent).toBe("Go")
        expect(copy?.querySelector("input,city-search,[autofocus],[onclick]")).toBeNull()
        expect(root.querySelectorAll("input")).toHaveLength(2)
      }),
    ),
  ))

it("replays the earlier DOM without a second render, live refs, duplicate IDs or journal entries", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* Effect.acquireRelease(
          Effect.sync(() => document.body.appendChild(document.createElement("main"))),
          (element) => Effect.sync(() => element.remove()),
        )
        const city = Query.define("test/travel", { success: Schema.Null, fetch: () => Effect.succeed(null) })
        const route = Route.define({
          id: "forecast",
          query: () => Route.query(city, {}),
          search: Schema.Struct({ tab: Schema.optionalKey(Schema.String) }),
        })
        let mounts = 0
        let draws = 0
        const click = () => {}
        const ref = Page.ref<HTMLElement, {}>()(() =>
          Effect.sync(() => {
            mounts++
          }),
        )
        const view = Page.template(route, (page, ui) => {
          draws++
          return ui.el("section", { id: "forecast", ref: ref({}), on: { click } }, page.search.tab ?? "hourly")
        })
        const app = WebRouter.define({
          router: routerOf([{ path: "/", route }]),
          pages: { forecast: { views: { ready: view } } },
        })
        const events: Array<RouterEvent> = []
        const painters: Array<RouterPainter> = []
        const inspector = Layer.effectContext(
          Effect.map(scopedInspection, (inspection) =>
            ScreenOverrides.context(inspection).pipe(
              Context.add(RouterJournal, {
                enabled: true,
                record: (event) => {
                  events.push(event)
                },
              }),
              Context.add(RouterInspector, {
                enabled: true,
                inspection: readRouter,
                attach: () => Effect.void,
                attachPainter: (painter) =>
                  Effect.sync(() => {
                    painters.push(painter)
                  }),
              }),
            ),
          ),
        )
        const runtime = yield* Layer.build(
          WebRouter.layer(app, { root }).pipe(
            Layer.provide(WebRouter.platform({ navigation: Navigation.layerMemory("https://app.test/") })),
            Layer.provide(Layer.merge(Session.anonymous, inspector)),
          ),
        )
        const router = routerIn(runtime, app.router)
        yield* router.firstScreen
        const initial = events.find((event) => event._tag === "NavigationEnded")!
        yield* router.navigate("/?tab=daily")
        expect(root.textContent).toBe("daily")
        const phases = events.filter((event) => event._tag === "RenderPhaseRecorded" && event.phase === "dom-patch")
        expect(phases).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ plan: "keep", patches: 0, mutations: 0, listenerChanges: 0, refChanges: 0 }),
            expect.objectContaining({ plan: "mount", listenerChanges: 1, refChanges: 1 }),
            expect.objectContaining({
              navigation: 2,
              plan: "update",
              patches: 1,
              listenerChanges: 0,
              refChanges: 0,
              cause: expect.stringContaining("search"),
            }),
          ]),
        )
        const before = { mounts, draws, count: events.length }
        for (let n = 0; n < 3; n++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* painters[0]!.paint(initial.seq)
              const copy = document.querySelector("[data-adeptus-past]")
              expect(copy?.textContent).toBe("hourly")
              expect(document.querySelectorAll("#forecast")).toHaveLength(1)
              expect(root.style.display).toBe("none")
              expect(root.textContent).toBe("daily")
            }),
          )
          expect(root.style.display).toBe("")
          expect(document.querySelector("[data-adeptus-past]")).toBeNull()
        }
        expect({ mounts, draws, count: events.length }).toEqual(before)
      }),
    ),
  ))
