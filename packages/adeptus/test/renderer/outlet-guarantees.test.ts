// @vitest-environment happy-dom
// What the outlet promises a view, whichever of its paths draws it: found while
// reducing its branching (7 Dec 2026). Each of these failed before.
import { Effect, Exit, Layer, Option, Scope } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { ViewRenderer } from "../../src/renderer"
import { renderer as templateRenderer } from "../../src/renderer/template"
import { Motion, WebRouter } from "../../src/web"
import type { ViewProps, ViewTools } from "../../src/web"
import { install } from "../../src/web/MotionSheet"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

it("mounts each nested layout, frame and page using the layer provided to WebRouter", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.scoped(
        Effect.gen(function* () {
          const team = Route.define({ id: "team", load: () => Effect.succeed("Team") })
          const child = Route.define({ id: "member", load: () => Effect.succeed("Ada") })
          const site = WebRouter.define({
            router: routerOf([{ path: "/team", layout: team, children: [{ path: "member", route: child }] }]),
            pages: {
              team: {
                views: {
                  ready: ({ document }) => {
                    const layout = document.createElement("section")
                    layout.dataset.routerOutlet = ""
                    return layout
                  },
                },
              },
              member: {
                views: {
                  frame: ({ document }) => {
                    const frame = document.createElement("article")
                    frame.dataset.routerSlot = ""
                    return frame
                  },
                  ready: ({ document, data }) => document.createTextNode(data),
                },
              },
            },
          })
          const renderer = Layer.succeed(ViewRenderer, {
            ...templateRenderer,
            mount(view, props) {
              const wrapper = props.document.createElement("div")
              wrapper.className = "rendered"
              wrapper.append(templateRenderer.mount(view, props, Option.none()))
              return wrapper
            },
          })
          const root = document.createElement("main")
          const platform = WebRouter.platform({
            cache: Caches.memory,
            navigation: Navigation.layerMemory("https://app.test/team/member"),
          })
          yield* Layer.build(WebRouter.layer(site, { root }).pipe(Layer.provide(Layer.merge(platform, renderer))))
          yield* Effect.promise(() =>
            expect
              .poll(() => root.querySelector(".rendered > section > .rendered > article > .rendered")?.textContent)
              .toBe("Ada"),
          )
        }),
      ),
      headless,
    ),
  ))

it("tells a page of its content only when that changed, as a layout is", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const data = { title: "first" }
      const route = Route.define({
        id: "page",
        load: () => Effect.succeed(data),
        actions: ({ action }) => ({ save: action({ run: () => Effect.void }) }),
      })
      const updates: Array<unknown> = []
      const statuses: Array<string> = []
      const tools: Array<ViewProps<{}, { title: string }, {}, {}>> = []
      const site = WebRouter.define({
        router: routerOf([{ path: "/p", route: route }]),
        pages: {
          page: {
            views: {
              ready: (props) => {
                tools.push(props)
                props.onUpdate((next) => updates.push(next.data))
                props.actionState(route, "save", (state) => statuses.push(state._tag))
                return document.createElement("p")
              },
            },
          },
        },
      })
      const app = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root: document.createElement("main") }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/p") }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* wholeRouter(site.router).pipe(Effect.provide(app.context))
      yield* Effect.promise(() => expect.poll(() => tools.length).toBe(1))
      // An action runs and ends: the router's state changes, the page's content does not.
      yield* router.act(route, "save", "/p")
      expect(statuses).toEqual(["Idle", "Pending", "Succeeded"])
      expect(updates).toEqual([])
      // Its data changes: told once, with the new data.
      tools[0]!.store.update(tools[0]!.dataKey, () => ({ title: "second" }))
      yield* Effect.promise(() => expect.poll(() => updates).toEqual([{ title: "second" }]))
      yield* app.close
    }),
  ))

it("leaves a page whose onUpdate failed without retrying the same content during navigation", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const origin = Route.define({ id: "origin", load: () => Effect.succeed("first") })
        const destination = Route.define({ id: "destination", load: () => Effect.succeed("next") })
        const attempts: string[] = []
        const observed: string[] = []
        const site = WebRouter.define({
          router: routerOf([
            { path: "/", route: origin },
            { path: "/next", route: destination },
          ]),
          pages: {
            origin: {
              views: {
                ready: (props) => {
                  const text = document.createTextNode(props.data)
                  props.onUpdate(({ data }) => {
                    attempts.push(data)
                    if (data === "broken") throw new Error("Cannot draw this update")
                    text.data = data
                  })
                  props.onUpdate(({ data }) => observed.push(data))
                  return text
                },
              },
            },
            destination: { views: { ready: (props) => document.createTextNode(props.data) } },
          },
        })
        const root = document.createElement("main")
        const url = new URL("https://app.test/")
        const platform = WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory(url.href) })
        const context = yield* Layer.build(
          WebRouter.layer(site, { root }).pipe(Layer.provide(platform), Layer.provide(headless)),
        )
        const router = yield* wholeRouter(site.router).pipe(Effect.provide(context))
        yield* Effect.promise(() => expect.poll(() => root.textContent).toBe("first"))
        const key = origin.cacheKey({ params: {}, url })
        yield* router.store.update(key, () => "broken")
        yield* Effect.promise(() => expect.poll(() => observed).toEqual(["broken"]))
        yield* router.store.update(key, () => "recovered")
        yield* Effect.promise(() => expect.poll(() => root.textContent).toBe("recovered"))
        yield* router.store.update(key, () => "broken")
        yield* Effect.promise(() => expect.poll(() => observed).toEqual(["broken", "recovered", "broken"]))

        yield* router.navigate("/next")
        expect(root.textContent).toBe("next")
        expect(attempts).toEqual(["broken", "recovered", "broken"])
      }),
    ),
  ))

it("ends what a page subscribed to when its view throws while it is mounted", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const broken = Route.define({ id: "broken", load: () => Effect.succeed("broken") })
      let failed: ViewTools | undefined
      const told: Array<string> = []
      const site = WebRouter.define({
        router: routerOf([
          { path: "/", route: home },
          { path: "/broken", route: broken },
        ]),
        pages: {
          home: { views: { ready: () => document.createElement("p") } },
          broken: {
            views: {
              ready: (props) => {
                failed = props
                props.linkState("/", (state) => told.push(state._tag))
                throw new Error("the view cannot draw")
              },
            },
          },
        },
      })
      const app = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root: document.createElement("main") }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* wholeRouter(site.router).pipe(Effect.provide(app.context))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      // Another reader of the same state, called after the outlet: by then the view
      // that failed is not on screen, and nothing of it listens.
      const seen: Array<boolean | undefined> = []
      router.subscribe((state) => {
        if (state.screen.routeId === "broken") seen.push(failed?.signal.aborted)
      })
      yield* Effect.exit(router.navigate("/broken"))
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.every((aborted) => aborted === true)).toBe(true)
      const before = told.length
      yield* Effect.exit(router.navigate("/"))
      expect(told.length).toBe(before)
      yield* app.close
    }),
  ))

it("ends what a page subscribed to when its frame throws around it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const framed = Route.define({ id: "framed", load: () => Effect.succeed("framed") })
      let inside: ViewTools | undefined
      const site = WebRouter.define({
        router: routerOf([
          { path: "/", route: home },
          { path: "/framed", route: framed },
        ]),
        pages: {
          home: { views: { ready: () => document.createElement("p") } },
          framed: {
            views: {
              frame: () => {
                throw new Error("the frame cannot draw")
              },
              ready: (props) => {
                inside = props
                return document.createElement("p")
              },
            },
          },
        },
      })
      const app = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root: document.createElement("main") }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* wholeRouter(site.router).pipe(Effect.provide(app.context))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const seen: Array<boolean | undefined> = []
      router.subscribe((state) => {
        if (state.screen.routeId === "framed") seen.push(inside?.signal.aborted)
      })
      yield* Effect.exit(router.navigate("/framed"))
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.every((aborted) => aborted === true)).toBe(true)
      yield* app.close
    }),
  ))

it("draws with the document and the base the app gives it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const route = Route.define({ id: "page", load: () => Effect.succeed("p") })
      const other = document.implementation.createHTMLDocument("another document")
      other.body.innerHTML = `<main id="view"></main>`
      const seen: Array<{ readonly document: Document; readonly url: string }> = []
      const site = WebRouter.define({
        router: routerOf([{ path: "/p", route: route }]),
        pages: {
          page: {
            views: {
              ready: (props) => {
                seen.push({ document: props.document, url: props.url.href })
                return props.document.createElement("p")
              },
            },
          },
        },
      })
      // A selector is looked up in the document given, and every view draws with it.
      const given = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root: "#view" }).pipe(
            Layer.provide(
              WebRouter.platform({
                document: other,
                base: new URL("https://base.test/app/"),
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/p"),
              }),
            ),
          ),
          headless,
        ),
      )
      yield* Effect.promise(() => expect.poll(() => seen.length).toBe(1))
      expect(seen[0]!.document).toBe(other)
      expect(seen[0]!.url).toBe("https://base.test/p")
      expect(other.querySelector("#view p")).not.toBeNull()
      yield* given.close
      // With no base, the history's own address.
      const host = other.createElement("main")
      const derived = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root: host }).pipe(
            Layer.provide(
              WebRouter.platform({
                document: other,
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/p"),
              }),
            ),
          ),
          headless,
        ),
      )
      yield* Effect.promise(() => expect.poll(() => seen.length).toBe(2))
      expect(seen[1]!.document).toBe(other)
      expect(seen[1]!.url).toBe("https://app.test/p")
      yield* derived.close
    }),
  ))

it("writes a motion's CSS in each document that uses it", () => {
  const first = document.implementation.createHTMLDocument("first")
  const second = document.implementation.createHTMLDocument("second")
  const motion = Motion.fadeIn({ duration: 123 })
  install(first, motion)
  install(first, motion)
  install(second, motion)
  const sheets = [first, second].map((each) => each.querySelector("style[data-adeptus-motion]")?.textContent ?? "")
  expect(sheets[0]!.split("@keyframes").length - 1).toBe(1)
  expect(sheets[1]!.split("@keyframes").length - 1).toBe(1)
})

it("moves a screen in the document the outlet draws in", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const next = Route.define({ id: "next", load: () => Effect.succeed("next") })
      const other = document.implementation.createHTMLDocument("another document")
      const types: Array<ReadonlyArray<string>> = []
      // A document with no window of its own counts as hidden: this one is on screen.
      Object.defineProperty(other, "hidden", { value: false })
      Object.assign(other, {
        startViewTransition: (options: {
          readonly types: ReadonlyArray<string>
          readonly update: () => Promise<unknown>
        }) => {
          types.push(options.types)
          const done = Promise.resolve(options.update()).then(() => undefined)
          return { ready: done, finished: done, updateCallbackDone: done }
        },
      })
      const host = other.createElement("main")
      other.body.append(host)
      const ready = (props: ViewTools) => props.document.createElement("p")
      const site = WebRouter.define({
        router: routerOf([
          { path: "/", route: home },
          { path: "/next", route: next },
        ]),
        pages: {
          home: { views: { ready } },
          next: { views: { ready }, transitions: { enter: Motion.fadeIn({ duration: 77 }) } },
        },
      })
      const app = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root: host }).pipe(
            Layer.provide(
              WebRouter.platform({
                document: other,
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/"),
              }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* wholeRouter(site.router).pipe(Effect.provide(app.context))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      yield* router.navigate("/next")
      expect(types).toEqual([["fade-in-77"]])
      expect(other.querySelector("style[data-adeptus-motion]")?.textContent).toContain("fade-in-77")
      expect(host.dataset.route).toBe("next")
      yield* app.close
    }),
  ))

// A transition the browser skips for the next one ends after the next one started: its
// end must not take away the scope the next one set on the document.
it("keeps the scope a newer transition set when an older one finishes", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const next = Route.define({ id: "next", load: () => Effect.succeed("next") })
      const last = Route.define({ id: "last", load: () => Effect.succeed("last") })
      const other = document.implementation.createHTMLDocument("another document")
      Object.defineProperty(other, "hidden", { value: false })
      // Each transition finishes when the test says so.
      const finishes: Array<() => void> = []
      Object.assign(other, {
        startViewTransition: (options: { readonly update: () => Promise<unknown> }) => {
          const updated = Promise.resolve(options.update()).then(() => undefined)
          const finished = new Promise<void>((resolve) => finishes.push(resolve))
          return { ready: updated, finished, updateCallbackDone: updated }
        },
      })
      const host = other.createElement("main")
      other.body.append(host)
      const ready = (props: ViewTools) => props.document.createElement("p")
      const enter = Motion.fadeIn({ duration: 50 })
      const site = WebRouter.define({
        router: routerOf([
          { path: "/", route: home },
          { path: "/next", route: next },
          { path: "/last", route: last },
        ]),
        pages: {
          home: { views: { ready } },
          next: { views: { ready }, transitions: { enter } },
          last: { views: { ready }, transitions: { enter } },
        },
      })
      const app = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root: host }).pipe(
            Layer.provide(
              WebRouter.platform({
                document: other,
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/"),
              }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* wholeRouter(site.router).pipe(Effect.provide(app.context))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      yield* router.navigate("/next")
      yield* router.navigate("/last")
      expect(finishes).toHaveLength(2)
      const root = other.documentElement
      expect(root.dataset.routerScope).toBe("root")
      finishes[0]!()
      yield* Effect.promise(() => Promise.resolve())
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)))
      // The older one's end leaves the newer one's scope.
      expect(root.dataset.routerScope).toBe("root")
      finishes[1]!()
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)))
      expect(root.dataset.routerScope).toBeUndefined()
      yield* app.close
    }),
  ))
