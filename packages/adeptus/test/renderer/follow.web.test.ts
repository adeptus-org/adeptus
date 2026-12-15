// @vitest-environment happy-dom
// A view follows a service's ref: told now and with each new value, for as long as
// the view, or the element that follows it, is on screen.
import { Context, Effect, Exit, Layer, Schema, Scope, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

class Drawer extends Context.Service<
  Drawer,
  {
    readonly open: SubscriptionRef.SubscriptionRef<boolean>
    readonly rows: SubscriptionRef.SubscriptionRef<ReadonlyArray<string>>
  }
>()("test/follow/Drawer") {}

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const tab = Schema.Struct({ tab: Schema.optional(Schema.String) })

/** An app whose shop layout holds a Drawer, built anew for each level: every one made is kept. */
const app = Effect.gen(function* () {
  const made: Array<Drawer["Service"]> = []
  const layer = Layer.effect(
    Drawer,
    Effect.gen(function* () {
      const drawer = {
        open: yield* SubscriptionRef.make(false),
        rows: yield* SubscriptionRef.make<ReadonlyArray<string>>(["a"]),
      }
      made.push(drawer)
      return drawer
    }),
  )
  // What each listener was told, by who was told.
  const told: Array<string> = []
  const dialogRef = Page.ref<HTMLDialogElement>()(
    Effect.fnUntraced(function* (dialog, tools) {
      const drawer = yield* Drawer
      tools.follow(drawer.open, (open) => {
        told.push(`dialog ${open}`)
        dialog.toggleAttribute("open", open)
      })
    }),
  )
  const rowRef = Page.ref<HTMLLIElement, string>()(
    Effect.fnUntraced(function* (_row, name, tools) {
      const drawer = yield* Drawer
      tools.follow(drawer.open, (open) => {
        told.push(`row ${name} ${open}`)
      })
    }),
  )
  const Dialog = Page.component({ uses: { drawer: Drawer } }, (_props: {}, _services, ui) =>
    ui.el("dialog", { ref: dialogRef() }),
  )
  // A row that goes while its page stays: what follows with it ends with it.
  const Rows = Page.component(
    { uses: { drawer: Drawer } },
    (props: { readonly names: ReadonlyArray<string> }, _services, ui) =>
      ui.el("ul", {}, ...props.names.map((name) => ui.el("li", { key: name, ref: rowRef(name) }, name))),
  )
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  const shop = Route.define({ id: "shop", search: tab, load: () => Effect.void, provides: layer })
  const item = Route.define({ id: "item", load: () => Effect.succeed(["a", "b"] as ReadonlyArray<string>) })
  const site = WebRouter.define({
    router: routerOf([
      { path: "/", route: home },
      { path: "/shop", layout: shop, children: [{ path: "item", route: item }] },
    ]),
    pages: {
      home: { views: { ready: Page.template(home, (page, ui) => ui.el("p", {}, page.data)) } },
      shop: {
        views: {
          ready: Page.template(shop, (_page, ui) =>
            ui.el("div", {}, Dialog(ui, {}), ui.el("main", { "data-router-outlet": "" })),
          ),
        },
      },
      item: {
        views: { ready: Page.template(item, (page, ui) => ui.el("section", {}, Rows(ui, { names: page.data }))) },
      },
    },
  })
  const root = document.createElement("main")
  const mounted = yield* built(
    Layer.provide(
      WebRouter.layer(site, { root }).pipe(
        Layer.provide(
          WebRouter.platform({
            cache: Caches.memory,
            navigation: Navigation.layerMemory("https://app.test/shop/item"),
          }),
        ),
      ),
      headless,
    ),
  )
  const router = yield* site.router.pipe(Effect.provide(mounted.context))
  const settled = (count: number) => Effect.promise(() => expect.poll(() => told.length).toBe(count))
  return { made, told, root, router, mounted, item, settled }
})

it("is told now, then each new value once, and a value equal to the last is not told again", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const w = yield* app
      yield* w.settled(3)
      expect(w.told).toEqual(["dialog false", "row a false", "row b false"])
      expect(w.root.querySelector("dialog")?.hasAttribute("open")).toBe(false)
      const drawer = w.made[0]!
      yield* SubscriptionRef.set(drawer.open, true)
      yield* w.settled(6)
      expect(w.told.slice(3).toSorted()).toEqual(["dialog true", "row a true", "row b true"])
      expect(w.root.querySelector("dialog")?.hasAttribute("open")).toBe(true)
      // The same value again: nobody is told.
      yield* SubscriptionRef.set(drawer.open, true)
      yield* Effect.sleep("20 millis")
      expect(w.told.length).toBe(6)
      yield* w.mounted.close
    }),
  ))

it("ends with the element that follows, while its page stays; and with the view, when it goes", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const w = yield* app
      yield* w.settled(3)
      const drawer = w.made[0]!
      // Row b goes from the list: the page stays, and row a keeps its ref without re-binding.
      yield* w.router.store.update(w.item.cacheKey({ params: {}, url: new URL("https://app.test/shop/item") }), () => [
        "a",
      ])
      yield* Effect.promise(() => expect.poll(() => w.root.querySelectorAll("li").length).toBe(1))
      expect(w.told.length).toBe(3)
      yield* SubscriptionRef.set(drawer.open, true)
      yield* w.settled(5)
      expect(w.told.slice(3).toSorted()).toEqual(["dialog true", "row a true"])
      // The whole screen goes: nothing follows the service any more.
      yield* Effect.exit(w.router.navigate("/"))
      yield* SubscriptionRef.set(drawer.open, false)
      yield* Effect.sleep("20 millis")
      expect(w.told.length).toBe(5)
      yield* w.mounted.close
    }),
  ))

it("follows only the mounted instance across visits and keeps it across search changes", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const w = yield* app
      yield* w.settled(3)
      for (const _ of [1, 2, 3]) {
        yield* Effect.exit(w.router.navigate("/"))
        yield* Effect.exit(w.router.navigate("/shop/item"))
      }
      // Four levels were built, one for each visit: each drawing followed its own.
      yield* Effect.promise(() => expect.poll(() => w.made.length).toBe(4))
      yield* w.settled(12)
      const before = w.told.length
      yield* SubscriptionRef.set(w.made[3]!.open, true)
      yield* w.settled(before + 3)
      // The levels that went are followed by nobody.
      for (const old of w.made.slice(0, 3)) yield* SubscriptionRef.set(old.open, true)
      yield* Effect.sleep("20 millis")
      expect(w.told.length).toBe(before + 3)
      // Search does not contribute to the layout's service identity, and a new query
      // keeps the page: its rows go on following the open drawer, told nothing anew.
      yield* w.router.navigate("/shop/item?tab=b")
      expect(w.made).toHaveLength(4)
      yield* Effect.sleep("20 millis")
      expect(w.told.length).toBe(before + 3)
      yield* SubscriptionRef.set(w.made[3]!.open, false)
      yield* w.settled(before + 6)
      expect(w.told.slice(before + 3).toSorted()).toEqual(["dialog false", "row a false", "row b false"])
      expect(w.told.filter((line) => line === "dialog false")).toHaveLength(5)
      yield* w.mounted.close
    }),
  ))
