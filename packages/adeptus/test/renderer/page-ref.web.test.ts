// @vitest-environment happy-dom
// Module-level `Page.ref`: stable identity across redraws when capture is equal,
// scoped Effect cleanup when capture changes or element unmounts, and browser-only
// service requirements (`ClientNeeds`) never asked of `ServerRouter.handler`.
import { Context, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { routerOf, routerIn, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { DocumentShell, served } from "../support/served"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

class Clipboard extends Context.Service<
  Clipboard,
  {
    readonly write: (text: string) => Effect.Effect<void>
  }
>()("test/page-ref/Clipboard") {}

it.live(
  "keeps a ref mounted across redraws when capture is equal, and closes its Scope when capture changes or unmounts",
  () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const item = Query.define("test/page-ref/item", {
        success: Schema.Struct({ id: Schema.String, count: Schema.Number }),
        staleTime: "1 hour",
        fetch: () => Effect.succeed({ id: "a", count: 1 }),
      })
      const route = Route.define({ id: "item", query: () => Route.query(item, {}) })
      const trackRef = Page.ref<HTMLElement, { readonly id: string }>()(
        Effect.fnUntraced(function* (_el, { id }) {
          log.push(`mount:${id}`)
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              log.push(`unmount:${id}`)
            }),
          )
        }),
      )
      const site = WebRouter.define({
        router: routerOf([{ path: "/", route }]),
        pages: {
          item: {
            views: {
              ready: Page.template(route, (page, ui) =>
                ui.el("section", { ref: trackRef({ id: page.data.id }) }, String(page.data.count)),
              ),
            },
          },
        },
      })
      const root = document.createElement("main")
      const mounted = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* wholeRouter(site.router).pipe(Effect.provide(mounted.context))
      yield* Effect.promise(() => expect.poll(() => root.querySelector("section")?.textContent).toBe("1"))
      expect(log).toEqual(["mount:a"])

      // Redraw with same capture (`id: "a"`), different `count`: ref stays mounted!
      const key = route.cacheKey({ params: {}, url: new URL("https://app.test/") })
      yield* router.store.update(key, () => ({ id: "a", count: 2 }))
      yield* Effect.promise(() => expect.poll(() => root.querySelector("section")?.textContent).toBe("2"))
      expect(log).toEqual(["mount:a"])

      // Redraw with changed capture (`id: "b"`): old Scope closes before new mounts!
      yield* router.store.update(key, () => ({ id: "b", count: 3 }))
      yield* Effect.promise(() => expect.poll(() => root.querySelector("section")?.textContent).toBe("3"))
      expect(log).toEqual(["mount:a", "unmount:a", "mount:b"])

      // Unmount closes the active ref Scope.
      yield* mounted.close
      expect(log).toEqual(["mount:a", "unmount:a", "mount:b", "unmount:b"])
    }),
)

it.live(
  "browser-only services yielded in Page.ref are provided on the client and never required by ServerRouter.handler",
  () =>
    Effect.gen(function* () {
      const copied: Array<string> = []
      const label = Query.define("test/page-ref/label", {
        success: Schema.String,
        fetch: () => Effect.succeed("hello"),
      })
      const route = Route.define({ id: "copy", query: () => Route.query(label, {}) })
      const copyRef = Page.ref<HTMLButtonElement, { readonly text: string }>()(
        Effect.fnUntraced(function* (button, { text }, tools, signal) {
          const clipboard = yield* Clipboard
          button.addEventListener("click", () => tools.run(clipboard.write(text)), { signal })
        }),
      )
      const site = WebRouter.define({
        router: routerOf([{ path: "/", route }]),
        pages: {
          copy: {
            views: {
              ready: Page.template(route, (page, ui) =>
                ui.el("button", { ref: copyRef({ text: page.data }) }, page.data),
              ),
            },
          },
        },
      })

      // SSR does NOT require `Clipboard` — compiles and renders HTML cleanly without it!
      const handle = served(
        ServerRouter.handler(site, { cache: testCache }),
        DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>"),
      )
      const html = yield* Effect.provide(
        Effect.flatMap(handle(new Request("https://app.test/")), (response) => Effect.promise(() => response.text())),
        headless,
      )
      expect(html).toMatch(/<button[^>]*>hello<\/button>/)

      // Client DOES receive `Clipboard` from its Layer and runs the ref behavior.
      const clipboardLayer = Layer.succeed(Clipboard, {
        write: (text) =>
          Effect.sync(() => {
            copied.push(text)
          }),
      })
      const root = document.createElement("main")
      const mounted = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root }).pipe(
            Layer.provide(clipboardLayer),
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
            ),
          ),
          headless,
        ),
      )
      yield* Effect.promise(() => expect.poll(() => root.querySelector("button")?.textContent).toBe("hello"))
      root.querySelector("button")!.click()
      yield* Effect.promise(() => expect.poll(() => copied).toEqual(["hello"]))
      yield* mounted.close
    }),
)

it.live("waits for async ref finalizers across rapid capture changes and when disposing the outlet", () =>
  Effect.gen(function* () {
    const log: Array<string> = []
    const releaseA = yield* Deferred.make<void>()
    const releaseC = yield* Deferred.make<void>()
    const closing = yield* Deferred.make<void>()
    const data = Query.define("test/page-ref/finalizers", {
      success: Schema.String,
      staleTime: "1 hour",
      fetch: () => Effect.succeed("a"),
    })
    const route = Route.define({ id: "item", query: () => Route.query(data, {}) })
    const track = Page.ref<HTMLElement, string>()((_el, id) =>
      Effect.gen(function* () {
        log.push("mount:" + id)
        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            log.push("closing:" + id)
            if (id === "a") yield* Deferred.await(releaseA)
            if (id === "c") {
              yield* Deferred.succeed(closing, undefined)
              yield* Deferred.await(releaseC)
            }
            log.push("closed:" + id)
          }),
        )
      }),
    )
    const root = document.createElement("main")
    const app = WebRouter.define({
      router: routerOf([{ path: "/", route }]),
      pages: {
        item: {
          views: { ready: Page.template(route, ({ data }, ui) => ui.el("section", { ref: track(data) }, data)) },
        },
      },
    })
    const mounted = yield* built(
      WebRouter.layer(app, { root }).pipe(
        Layer.provide(
          WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
        ),
        Layer.provide(headless),
      ),
    )
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    const key = route.cacheKey({ params: {}, url: new URL("https://app.test/") })
    yield* router.store.update(key, () => "b")
    yield* Effect.promise(() => expect.poll(() => root.textContent).toBe("b"))
    yield* router.store.update(key, () => "c")
    yield* Effect.promise(() => expect.poll(() => root.textContent).toBe("c"))
    expect(log).toEqual(["mount:a", "closing:a"])
    yield* Deferred.succeed(releaseA, undefined)
    yield* Effect.promise(() => expect.poll(() => log).toEqual(["mount:a", "closing:a", "closed:a", "mount:c"]))
    const dispose = yield* Effect.forkChild(mounted.close)
    yield* Deferred.await(closing)
    expect(dispose.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(releaseC, undefined)
    yield* Fiber.join(dispose)
    expect(log.slice(-2)).toEqual(["closing:c", "closed:c"])
  }),
)
