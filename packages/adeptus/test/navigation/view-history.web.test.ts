// @vitest-environment happy-dom
// A view moves through the history as the reader does, and reads where Back would go:
// what a link that closes a page needs to return to where the reader came from.
import { Effect, Exit, Layer, Option, Scope } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const list = Route.define({ id: "list", load: () => Effect.succeed("list") })
const item = Route.define({ id: "item", load: () => Effect.succeed("item") })

const forwardRef = Page.ref<HTMLButtonElement>()((button, tools) =>
  Effect.sync(() => {
    button.addEventListener("click", () => tools.forward(), { signal: tools.signal })
  }),
)

const closeRef = Page.ref<HTMLButtonElement>()((button, tools) =>
  Effect.sync(() => {
    button.dataset.from = Option.match(tools.urlAt(-1), { onNone: () => "nowhere", onSome: (url) => url.pathname })
    button.addEventListener(
      "click",
      () =>
        Option.match(
          Option.filter(tools.urlAt(-1), (url) => url.pathname === "/"),
          {
            onSome: () => tools.back(),
            onNone: () => tools.navigate("/", { history: "replace" }),
          },
        ),
      { signal: tools.signal },
    )
  }),
)

/** A page with a link that closes it: back to the list, when the reader came from it. */
const site = WebRouter.define({
  router: routerOf([
    { path: "/", route: list },
    { path: "/item", route: item },
  ]),
  pages: {
    list: {
      views: {
        ready: Page.template(list, (_page, ui) =>
          ui.el(
            "div",
            {},
            ui.el("a", { href: "/item" }, "Open"),
            ui.el("button", { type: "button", "data-again": "", ref: forwardRef() }, "Again"),
          ),
        ),
      },
    },
    item: {
      views: {
        ready: Page.template(item, (_page, ui) =>
          ui.el(
            "button",
            {
              type: "button",
              ref: closeRef(),
            },
            "Close",
          ),
        ),
      },
    },
  },
})

const mounted = (href: string) =>
  Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory(href)
    const root = document.createElement("main")
    const app = yield* built(
      Layer.provide(
        WebRouter.layer(site, { root }).pipe(
          Layer.provide(
            WebRouter.platform({
              cache: Caches.memory,
              navigation: Layer.succeed(Navigation.Navigation, memory.backend),
            }),
          ),
        ),
        headless,
      ),
    )
    const router = yield* site.router.pipe(Effect.provide(app.context))
    return { memory, root, router, close: app.close }
  })

it("reached from the list, its closing link goes Back: the history has no entry more", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { memory, root, router, close } = yield* mounted("https://app.test/")
      yield* Effect.promise(() => expect.poll(() => root.querySelector("a")?.textContent).toBe("Open"))
      yield* router.navigate("/item")
      yield* Effect.promise(() => expect.poll(() => root.querySelector("button")?.dataset.from).toBe("/"))
      expect(memory.entries()).toEqual(["/", "/item"])
      root.querySelector("button")!.click()
      yield* Effect.promise(() => expect.poll(() => root.querySelector("a")?.textContent).toBe("Open"))
      // Back, not a third entry: Forward still leads to the item.
      expect(memory.entries()).toEqual(["/", "/item"])
      expect(memory.index()).toBe(0)
      expect(Option.map(yield* router.urlAt(1), (url) => url.pathname)).toEqual(Option.some("/item"))
      yield* close
    }),
  ))

it("opened directly, there is nowhere to go back to: its closing link replaces the entry", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { memory, root, router, close } = yield* mounted("https://app.test/item")
      yield* Effect.promise(() => expect.poll(() => root.querySelector("button")?.dataset.from).toBe("nowhere"))
      expect(yield* router.urlAt(-1)).toEqual(Option.none())
      root.querySelector("button")!.click()
      yield* Effect.promise(() => expect.poll(() => root.querySelector("a")?.textContent).toBe("Open"))
      expect(memory.entries()).toEqual(["/"])
      yield* close
    }),
  ))

it("a view goes Forward too", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { memory, root, router, close } = yield* mounted("https://app.test/")
      yield* Effect.promise(() => expect.poll(() => root.querySelector("a")?.textContent).toBe("Open"))
      yield* router.navigate("/item")
      yield* Effect.promise(() => expect.poll(() => root.querySelector("button")?.textContent).toBe("Close"))
      root.querySelector("button")!.click()
      yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-again]")?.textContent).toBe("Again"))
      root.querySelector<HTMLButtonElement>("[data-again]")!.click()
      yield* Effect.promise(() => expect.poll(() => root.querySelector("button")?.textContent).toBe("Close"))
      expect(memory.index()).toBe(1)
      yield* close
    }),
  ))
