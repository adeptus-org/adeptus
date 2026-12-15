// @vitest-environment happy-dom
// What a ready view is handed of its level: its services, and a way to run an Effect
// for as long as the view is on screen.
import { Context, Deferred, Effect, Exit, Layer, Scope, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

class Drawer extends Context.Service<
  Drawer,
  {
    readonly open: SubscriptionRef.SubscriptionRef<boolean>
  }
>()("test/view-services/Drawer") {
  static readonly layer = Layer.effect(
    Drawer,
    Effect.map(SubscriptionRef.make(false), (open) => ({ open })),
  )
}

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

it("a layout's view and its page's are handed the same level's services; run changes them from an event", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const shop = Route.define({ id: "shop", load: () => Effect.void, provides: Drawer.layer })
      const item = Route.define({ id: "item", load: () => Effect.succeed("item") })
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const seen: Array<{ readonly where: string; readonly drawer: Drawer["Service"] }> = []
      const ended = yield* Deferred.make<void>()
      const site = WebRouter.define({
        router: routerOf([
          { path: "/", route: home },
          { path: "/shop", layout: shop, children: [{ path: "item", route: item }] },
        ]),
        pages: {
          home: { views: { ready: (props) => props.document.createTextNode(props.data) } },
          shop: {
            views: {
              ready: (props) => {
                seen.push({ where: "shop", drawer: Context.getUnsafe(props.services, Drawer) })
                const section = props.document.createElement("section")
                section.dataset.routerOutlet = ""
                return section
              },
            },
          },
          item: {
            views: {
              ready: (props) => {
                const drawer = Context.getUnsafe(props.services, Drawer)
                seen.push({ where: "item", drawer })
                const button = props.document.createElement("button")
                button.addEventListener("click", () => props.run(SubscriptionRef.set(drawer.open, true)), {
                  signal: props.signal,
                })
                // An Effect still running when the view goes is interrupted with it.
                props.run(Effect.onInterrupt(Effect.never, () => Deferred.succeed(ended, undefined)))
                return button
              },
            },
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
      yield* Effect.promise(() => expect.poll(() => seen.map((one) => one.where)).toEqual(["shop", "item"]))
      expect(seen[0]!.drawer).toBe(seen[1]!.drawer)
      const drawer = seen[0]!.drawer
      expect(yield* SubscriptionRef.get(drawer.open)).toBe(false)
      root.querySelector("button")!.click()
      yield* Effect.promise(() => expect.poll(() => SubscriptionRef.getUnsafe(drawer.open)).toBe(true))
      yield* Effect.exit(router.navigate("/"))
      yield* Deferred.await(ended)
      yield* mounted.close
    }),
  ))
