// @vitest-environment happy-dom
import { Cause, Context, Deferred, Effect, Exit, Layer, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { ServerRouter } from "../../src/server"
import { Page, type ViewTools, WebRouter } from "../../src/web"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { routerOf, routerIn } from "../support/router"
import { DocumentShell, served } from "../support/served"

class Attach extends Context.Service<
  Attach,
  {
    readonly make: (
      canvas: HTMLCanvasElement,
    ) => Effect.Effect<{ readonly canvas: HTMLCanvasElement }, never, Scope.Scope>
  }
>()("test/element-resource/Attach") {}

const data = Query.define("test/map/panels", {
  success: Schema.Array(Schema.String),
  staleTime: "1 hour",
  fetch: () => Effect.succeed(["a", "b"]),
})
const route = Route.define({ id: "maps", query: () => Route.query(data, {}) })
const url = new URL("https://app.test/")
const key = route.cacheKey({ params: {}, url })

const appWith = (commits: string[], clicks: string[]) => {
  const Panel = Page.component(
    {
      state: () => Page.elementResource<HTMLCanvasElement>()((canvas) => Attach.use((service) => service.make(canvas))),
    },
    (props: { name: string; position: number }, _, ui) => {
      const scene = ui.state.value
      return ui.el(
        "section",
        {},
        ui.el("canvas", {
          id: props.name,
          ref: scene.bind(({ canvas }) => {
            commits.push(canvas.id + props.position)
          }),
        }),
        ui.el(
          "button",
          {
            on: {
              click: () =>
                scene.use(({ canvas }) => {
                  clicks.push(canvas.id)
                }),
            },
          },
          props.name,
        ),
      )
    },
  )
  return WebRouter.define({
    router: routerOf([{ path: "/", route }]),
    pages: {
      maps: {
        views: {
          ready: Page.template(route, ({ data }, ui) =>
            ui.el("main", {}, ...data.map((name, position) => Panel(ui, { key: name, name, position }))),
          ),
        },
      },
    },
  })
}

const mount = Effect.fnUntraced(function* (app: ReturnType<typeof appWith>, make: Attach["Service"]["make"]) {
  const root = document.createElement("div")
  const scope = yield* Scope.make()
  const context = yield* Layer.buildWithScope(
    WebRouter.layer(app, { root }).pipe(
      Layer.provide(Layer.succeed(Attach, { make })),
      Layer.provide(WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory(url.href) })),
      Layer.provide(headless),
    ),
    scope,
  )
  const router = routerIn(context, app.router)
  yield* router.firstScreen
  const show = (...names: string[]) => router.store.update(key, () => names)
  return { root, show, close: Scope.close(scope, Exit.void) }
})

it("scopes resources per keyed component, preserving owners and sibling commands across moves", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const commits: string[] = []
      const clicks: string[] = []
      const attached: HTMLCanvasElement[] = []
      const released: HTMLCanvasElement[] = []
      const { root, show, close } = yield* mount(appWith(commits, clicks), (canvas) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            attached.push(canvas)
            return { canvas }
          }),
          (owner) =>
            Effect.sync(() => {
              released.push(owner.canvas)
            }),
        ),
      )
      yield* Effect.promise(() => expect.poll(() => commits).toEqual(["a0", "b1"]))
      const [a, b] = attached
      const [first, second] = root.querySelectorAll("button")
      first.click()
      yield* show("b", "a")
      yield* Effect.promise(() => expect.poll(() => commits.slice(-2)).toEqual(["b0", "a1"]))
      expect(root.querySelector("canvas")).toBe(b)
      second.click()
      expect(clicks).toEqual(["a", "b"])
      expect(attached).toHaveLength(2)
      expect(released).toEqual([])
      yield* show("b")
      yield* Effect.promise(() => expect.poll(() => released).toEqual([a]))
      first.click()
      second.click()
      expect(clicks).toEqual(["a", "b", "b"])
      yield* close
      expect(released).toEqual([a, b])
    }),
  ))

it("publishes just the last draw after acquisition and drops a removed element's late result", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const commits: string[] = []
      const clicks: string[] = []
      const released: string[] = []
      const acquiring: string[] = []
      const gate = yield* Deferred.make<void>()
      const { root, show, close } = yield* mount(appWith(commits, clicks), (canvas) =>
        Effect.acquireRelease(
          Effect.gen(function* () {
            acquiring.push(canvas.id)
            yield* Deferred.await(gate)
            return { canvas }
          }),
          (owner) =>
            Effect.sync(() => {
              released.push(owner.canvas.id)
            }),
        ),
      )
      yield* Effect.promise(() => expect.poll(() => acquiring).toEqual(["a", "b"]))
      root.querySelector("button")?.click()
      yield* show("b")
      yield* Effect.promise(() => expect.poll(() => root.textContent).toBe("b"))
      expect(commits).toEqual([])
      yield* Deferred.succeed(gate, undefined)
      yield* Effect.promise(() => expect.poll(() => released).toEqual(["a"]))
      yield* Effect.promise(() => expect.poll(() => commits).toEqual(["b0"]))
      expect(clicks).toEqual([])
      yield* close
      expect(released).toEqual(["a", "b"])
    }),
  ))

it("renders without the browser service or resource callbacks on the server", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const commits: string[] = []
      const serve = served(
        ServerRouter.handler(appWith(commits, []), { cache: testCache }),
        DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>"),
      )
      const response = yield* serve(new Request(url))
      const html = yield* Effect.promise(() => response.text())
      expect(html).toContain('<canvas id="a"')
      expect(html).toContain('<canvas id="b"')
      expect(commits).toEqual([])
    }).pipe(Effect.provide(headless)),
  ))

it("rejects a second owner, ignores abandoned bindings and keeps handles out of JSON", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const ready = yield* Deferred.make<ViewTools>()
        const events: string[] = []
        const scene = Page.elementResource<HTMLCanvasElement>()((canvas, tools) =>
          Effect.as(Deferred.succeed(ready, tools), canvas),
        )
        const binding = scene.bind(() => {
          events.push("first")
        })
        expect(binding.capture).toBeUndefined()
        const site = WebRouter.define({
          router: routerOf([{ path: "/", route }]),
          pages: { maps: { views: { ready: Page.template(route, (_, ui) => ui.el("canvas", { ref: binding })) } } },
        })
        const root = document.createElement("div")
        const scope = yield* Scope.fork(yield* Effect.scope, "sequential")
        const context = yield* Layer.buildWithScope(
          WebRouter.layer(site, { root }).pipe(
            Layer.provide(WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory(url.href) })),
            Layer.provide(headless),
          ),
          scope,
        )
        yield* routerIn(context, site.router).firstScreen
        const tools = yield* Deferred.await(ready)
        const second = document.createElement("canvas")
        const other = scene.bind(() => {
          events.push("other")
        })
        other.commit?.(second)
        const failure = yield* Effect.flip(Effect.sandbox(other.run(second, tools, new AbortController().signal)))
        expect(Cause.squash(failure)).toMatchObject({ _tag: "ElementResourceInUse" })
        scene.bind(() => {
          events.push("discarded")
        })
        const command = scene.use((canvas) => {
          expect(canvas).toBe(root.querySelector("canvas"))
          events.push("command")
        })
        yield* command
        expect(events).toEqual(["first", "command"])
        expect(JSON.stringify({ scene })).toBe("{}")
        yield* Scope.close(scope, Exit.void)
        yield* command
        expect(events).toEqual(["first", "command"])
      }),
    ),
  ))
