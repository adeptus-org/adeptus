// @vitest-environment happy-dom
// Time, logs and state changes go through Effect, so a test owns them.
import { Deferred, Effect, Exit, Fiber, Layer, Logger, Schema, Scope, Option } from "effect"
import { parseHTML } from "../support/html"
import { TestClock } from "effect/testing"
import { expect, it, vi } from "vitest"
import { initialPayload } from "../../src/web/DocumentHydration"
import { scopedInspection } from "../../src/dom/Inspection"
import * as Departures from "../../src/navigation/browser/Departures"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as KeyedLock from "../../src/core/loads/KeyedLock"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import { valueQuery } from "../support/value-query"
import { routerOf, wholeRouter } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, testCache } from "../support/defaults"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const text = (value: string) => document.createTextNode(value)

/** The memory history, with every navigation started by `source`, as a click on it. */
const fromSource = (initial: string, source: Element) =>
  Layer.effect(
    Navigation.Navigation,
    Effect.map(Navigation.makeMemory(initial), ({ backend }) =>
      Navigation.Navigation.of({
        ...backend,
        listen: (handler) =>
          backend.listen({ ...handler, decide: (request) => handler.decide({ ...request, source }) }),
      }),
    ),
  )

/** Lets every fiber the test started run as far as it can. */
const drain = Effect.repeat(Effect.yieldNow, { times: 20 })

it("an element says it is pending after `pendingAfter` on the app's clock, not the machine's", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
        const slow = Route.define({ id: "slow", load: () => Effect.as(Deferred.await(gate), "slow") })
        const host = document.createElement("main")
        const link = document.createElement("a")
        const scope = yield* Scope.make()
        const site = WebRouter.define({
          router: routerOf([
            { path: "/", route: home },
            { path: "/slow", route: slow },
          ]),
          pages: {
            home: { views: { ready: (props) => text(props.data) } },
            slow: { views: { ready: (props) => text(props.data) } },
          },
        })
        const built = yield* Layer.buildWithScope(
          WebRouter.layer(site, { root: host, pendingAfter: 100 }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: fromSource("https://app.test/", link) }),
            ),
          ),
          scope,
        )
        const router = yield* wholeRouter(site.router).pipe(Effect.provide(built))
        yield* drain
        const going = yield* Effect.forkChild(router.navigate("/slow"))
        yield* drain
        expect(router.snapshot().origin?.phase).toBe("pending")
        expect(link.getAttribute("data-navigation")).toBeNull()
        yield* TestClock.adjust("99 millis")
        yield* drain
        expect(link.getAttribute("data-navigation")).toBeNull()
        yield* TestClock.adjust("1 millis")
        yield* drain
        expect(link.getAttribute("data-navigation")).toBe("pending")
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.join(going)
        yield* drain
        expect(host.textContent).toBe("slow")
        expect(link.getAttribute("data-navigation")).toBeNull()
        yield* Scope.close(scope, Exit.void)
      }).pipe(Effect.provide(TestClock.layer())),
      headless,
    ),
  ))

it("a layout without its outlet warns through the app's Logger", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const logged: Array<string> = []
        const capture = Logger.make(({ message, logLevel }) => {
          logged.push(`${logLevel}: ${String(message)}`)
        })
        const child = Route.define({ id: "inside", load: () => Effect.succeed("inside") })
        const shell = Route.define({ id: "shell", load: () => Effect.succeed("shell") })
        const host = document.createElement("main")
        const scope = yield* Scope.make()
        yield* Layer.buildWithScope(
          WebRouter.layer(
            WebRouter.define({
              router: routerOf([{ path: "/", layout: shell, children: [{ path: "inside", route: child }] }]),
              pages: {
                // No element marked data-router-outlet: the router adds one, and says so.
                shell: { views: { ready: () => document.createElement("section") } },
                inside: { views: { ready: (props) => text(props.data) } },
              },
            }),
            { root: host },
          ).pipe(
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/inside"),
              }),
            ),
          ),
          scope,
        ).pipe(Effect.provide(Logger.layer([capture])))
        yield* Effect.promise(() => expect.poll(() => host.textContent).toBe("inside"))
        expect(logged.some((line) => line.includes("has no element marked data-router-outlet"))).toBe(true)
        yield* Scope.close(scope, Exit.void)
      }),
      headless,
    ),
  ))

it("a key's write lock lives only while a write holds it or waits for it", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const locks = yield* KeyedLock.make
        const inside = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const order: Array<string> = []
        const first = yield* Effect.forkChild(
          locks.withLock("a")(
            Effect.gen(function* () {
              order.push("first in")
              yield* Deferred.succeed(inside, undefined)
              yield* Deferred.await(release)
              order.push("first out")
            }),
          ),
        )
        yield* Deferred.await(inside)
        const second = yield* Effect.forkChild(locks.withLock("a")(Effect.sync(() => order.push("second"))))
        yield* drain
        expect(order).toEqual(["first in"])
        expect(yield* locks.held).toEqual(["a"])
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(first)
        yield* Fiber.join(second)
        expect(order).toEqual(["first in", "first out", "second"])
        // A thousand keys written once each leave no lock behind.
        yield* Effect.forEach(
          Array.from({ length: 1000 }, (_, i) => `k${i}`),
          (key) => locks.withLock(key)(Effect.void),
          {
            concurrency: 16,
            discard: true,
          },
        )
        expect(yield* locks.held).toEqual([])
      }),
    ),
  ))

it("the store's writes of many keys keep counting, one at a time per key", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* Store.Store
        const keys = Array.from({ length: 50 }, (_, i) => Store.key(`n${i}`, Schema.Number))
        yield* Effect.forEach(
          keys,
          (key) => store.adopt(key.name, 0, { lifetime: { freshFor: 60_000, usableFor: null } }),
          { discard: true },
        )
        yield* Effect.forEach(
          keys.flatMap((key) => [key, key, key]),
          (key) => store.update(key, (n) => n + 1),
          {
            concurrency: "unbounded",
            discard: true,
          },
        )
        expect(keys.map((key) => Option.getOrNull(store.peek(key.name))?.data)).toEqual(keys.map(() => 3))
      }).pipe(Effect.provide(Layer.merge(layerMemory, headless))),
    ),
  ))

it("a value held goes stale when the TestClock says so", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* Store.Store
        const key = Store.DataKey.make("k")
        yield* store.read(key, { staleMillis: 1_000, force: false, load: Effect.succeed(1) })
        expect(Option.getOrNull(store.peek(key))?.stale).toBe(false)
        yield* TestClock.adjust("999 millis")
        expect((yield* store.read(key, { staleMillis: 1_000, force: false, load: Effect.succeed(2) })).source).toBe(
          "cache",
        )
        yield* TestClock.adjust("1 millis")
        expect(Option.getOrNull(store.peek(key))?.stale).toBe(true)
      }).pipe(Effect.provide(Layer.merge(layerMemory, headless)), Effect.provide(TestClock.layer())),
    ),
  ))

it("two changes of one layout's resources at once both stay", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const a = yield* Deferred.make<string>()
        const b = yield* Deferred.make<string>()
        const page = Route.define({ id: "p", load: () => Effect.succeed("p") })
        const shell = Route.define({
          id: "shell",
          load: () => Effect.succeed("shell"),
          resources: () => ({ a: Route.query(A.query, {}), b: Route.query(B.query, {}) }),
        })
        const A = valueQuery("test/effect-purity/a", Schema.String, Deferred.await(a))
        const B = valueQuery("test/effect-purity/b", Schema.String, Deferred.await(b))
        const router = yield* Router.make({
          routes: Route.tree([{ path: "/", layout: shell, children: [{ path: "p", route: page }] }]),
        }).pipe(Effect.provide(yield* Layer.build(Layer.mergeAll(A.layer, B.layer))))
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
        // Both answers at once: each change of the layout is worked out from the state it
        // changes, in one step, so neither writes over the other.
        yield* Effect.all([Deferred.succeed(a, "A"), Deferred.succeed(b, "B")])
        yield* Effect.promise(() =>
          expect
            .poll(() => {
              const screen = router.snapshot().screen
              return screen._tag === "Ready" ? screen.layouts[0]?.resources : null
            })
            .toEqual({ a: { _tag: "Ready", value: "A" }, b: { _tag: "Ready", value: "B" } }),
        )
      }).pipe(
        Effect.provide(Layer.merge(layerMemory, headless)),
        Effect.provide(Navigation.layerMemory("https://app.test/p")),
      ),
    ),
  ))

it("a screen drawn on the server logs through the request's own Logger", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const logged: Array<string> = []
        const capture = Logger.make(({ message }) => {
          logged.push(String(message))
        })
        const Item = Schema.Struct({ id: Schema.String })
        class ItemById extends Query.Service<ItemById>()("test/effect-purity/ItemById", {
          args: { id: Schema.String },
          success: Item,
        }) {
          static readonly layer = this.toLayer(({ id }) => Effect.succeed({ id }))
        }
        const params = Schema.Struct({ id: Schema.String })
        const item = Route.define({
          id: "item",
          params,
          query: ({ params }) => Route.query(ItemById, { id: params.id }),
        })
        const shell = Route.define({
          id: "shell",
          params,
          query: ({ params }) => Route.query(ItemById, { id: params.id }),
        })
        const handle = served(
          ServerRouter.handler(
            WebRouter.define({
              router: routerOf([{ path: "/items/:id", layout: shell, index: item }]),
              pages: {
                // No element marked data-router-outlet: the outlet adds one, and warns.
                shell: { views: { ready: (props) => props.document.createElement("section") } },
                item: { views: { ready: (props) => props.document.createTextNode(props.data.id) } },
              },
            }),
            { cache: testCache },
          ),
          DocumentShell.layerDom({
            template: `<!doctype html><html><body><main id="view"></main></body></html>`,
            parse: (html) => parseHTML(html),
          }),
        )
        const response = yield* handle(new Request("https://app.test/items/7")).pipe(
          Effect.provide(ItemById.layer),
          Effect.provide(Logger.layer([capture])),
        )
        expect(yield* Effect.promise(() => response.text())).toMatch(
          /<section><div[^>]*data-router-outlet[^>]*>7<\/div><\/section>/,
        )
        expect(logged.some((line) => line.includes("has no element marked data-router-outlet"))).toBe(true)
      }),
      headless,
    ),
  ))

it("a view is told of its action when that changes, and not of changes elsewhere", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const release = yield* Deferred.make<void>()
        const item = Route.define({
          id: "item",
          load: () => Effect.succeed("item"),
          actions: ({ action }) => ({ rename: action({ run: () => Deferred.await(release) }) }),
        })
        const told: Array<unknown> = []
        const host = document.createElement("main")
        const scope = yield* Scope.make()
        const site = WebRouter.define({
          router: routerOf([{ path: "/item", route: item }]),
          pages: {
            item: {
              views: {
                ready: (props) => {
                  props.actionState(item, "rename", (state) => told.push(state))
                  return props.document.createTextNode(props.data)
                },
              },
            },
          },
        })
        const built = yield* Layer.buildWithScope(
          WebRouter.layer(site, { root: host }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/item") }),
            ),
          ),
          scope,
        )
        const router = yield* wholeRouter(site.router).pipe(Effect.provide(built))
        yield* drain
        while (router.snapshot().screen._tag !== "Ready") yield* Effect.yieldNow
        yield* drain
        const form = new FormData()
        form.set("intent", "rename")
        form.set("title", "Órbita")
        const sending = yield* Effect.forkChild(router.submit("/item", form))
        while (told.length < 2) yield* Effect.yieldNow
        // Changes the view shows nothing of: it is told nothing.
        yield* router.store.invalidate("elsewhere")
        yield* router.store.set(Store.key("other", Schema.String), "changed")
        yield* drain
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(sending)
        yield* drain
        expect(told).toEqual([
          { _tag: "Idle" },
          { _tag: "Pending", input: { title: "Órbita" } },
          { _tag: "Succeeded", input: { title: "Órbita" }, result: undefined },
        ])
        yield* Scope.close(scope, Exit.void)
      }).pipe(Effect.provide(TestClock.layer())),
      headless,
    ),
  ))

it("a server payload that does not decode warns through the app's Logger, not the console", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const logged: Array<string> = []
      const capture = Logger.make(({ message, logLevel }) => {
        logged.push(`${logLevel}: ${Array.isArray(message) ? message.join(" ") : String(message)}`)
      })
      const page = document.implementation.createHTMLDocument("payload")
      const script = page.createElement("script")
      script.id = "router-payload"
      script.textContent = "{ not json"
      page.body.append(script)
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
      const payload = yield* initialPayload(page, () => new URL("https://app.test/"), "router-payload", page.body).pipe(
        Effect.provide(Logger.layer([capture])),
      )
      expect(Option.isNone(payload)).toBe(true)
      expect(
        logged.some(
          (line) => line.startsWith("Warn") && line.includes("Ignored invalid SSR payload in #router-payload"),
        ),
      ).toBe(true)
      expect(warn).not.toHaveBeenCalled()
      warn.mockRestore()
    }),
  ))

it("a navigation the page started is forgotten after a second of the app's clock", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const departures = yield* Departures.make
        departures.start()
        yield* TestClock.adjust("999 millis")
        expect(departures.taken(new Event("beforeunload"))).toBe(true)
        departures.start()
        yield* TestClock.adjust("1 second")
        expect(departures.taken(new Event("beforeunload"))).toBe(false)
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  ))

it("an inspection times a component's redraws on the app's clock", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const inspection = yield* scopedInspection
        const element = document.createElement("section")
        yield* TestClock.adjust("5 seconds")
        inspection.recordComponentRedraw(element)
        inspection.recordComponentRedraw(element)
        expect(inspection.getComponentRedrawStats(element)).toEqual({ total: 2, perSecond: 2, lastAt: 5000 })
        yield* TestClock.adjust("2 seconds")
        expect(inspection.getComponentRedrawStats(element)).toEqual({ total: 2, perSecond: 0, lastAt: 5000 })
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  ))
