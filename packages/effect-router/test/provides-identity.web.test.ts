// @vitest-environment happy-dom
// A layout whose level holds services is drawn again when that level's scope is
// renewed (its query changed), so no view on screen holds services already released.
// One that holds none stays, as before.
import { Context, Effect, Exit, Layer, Schema, Scope, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { Route, Session } from "../src"
import { Navigation } from "../src/advanced"
import { WebRouter } from "../src/web"
import { routerOf } from "./support/router"
import * as Caches from "../src/cache"
import { drawsNothing, headless } from "./support/headless"

class Drawer extends Context.Service<Drawer, { readonly id: number }>()("test/provides-identity/Drawer") {}

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const tab = Schema.Struct({ tab: Schema.optional(Schema.String) })

const app = (provides: boolean) => {
  const built: Array<number> = []
  const released: Array<number> = []
  const drawer = Layer.effect(Drawer, Effect.acquireRelease(
    Effect.sync(() => {
      built.push(built.length + 1)
      return { id: built.length }
    }),
    (one) => Effect.sync(() => { released.push(one.id) }),
  ))
  const shop = provides
    ? Route.define({ id: "shop", search: tab, load: () => Effect.void, provides: [drawer] })
    : Route.define({ id: "shop", search: tab, load: () => Effect.void })
  const item = Route.define({ id: "item", load: () => Effect.succeed("item") })
  // Each drawing of the layout, and whether it was ended.
  const drawn: Array<AbortSignal> = []
  const site = WebRouter.define({
    router: routerOf([{ path: "/shop", layout: shop, children: [{ path: "item", route: item }] }]),
    pages: {
      shop: { views: { ready: (props) => {
        drawn.push(props.signal)
        const section = props.document.createElement("section")
        section.dataset.routerOutlet = ""
        return section
      } } },
      item: { views: { ready: (props) => props.document.createTextNode(props.data) } },
    },
  })
  return { site, built, released, drawn }
}

it.each([
  { provides: true, drawings: 2, live: 1, builds: [1, 2], releases: [1] },
  { provides: false, drawings: 1, live: 1, builds: [], releases: [] },
])("a new query for the layout: provides $provides, drawn $drawings times", ({ provides, drawings, live, builds, releases }) =>
  Effect.runPromise(Effect.gen(function*() {
    const { site, built: made, released, drawn } = app(provides)
    const mounted = yield* built(Layer.provide(WebRouter.layer(site, { root: document.createElement("main") })
      .pipe(Layer.provide(WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/shop/item?tab=a") }))), headless))
    const router = yield* site.router.pipe(Effect.provide(mounted.context))
    yield* Effect.promise(() => expect.poll(() => drawn.length).toBe(1))
    yield* Effect.exit(router.navigate("/shop/item?tab=b"))
    yield* Effect.promise(() => expect.poll(() => drawn.length).toBe(drawings))
    expect(drawn.filter((signal) => !signal.aborted).length).toBe(live)
    expect(made).toEqual(builds)
    expect(released).toEqual(releases)
    yield* mounted.close
  })))

it("another session: the level is built again, and the layout is drawn again with it", () =>
  Effect.runPromise(Effect.gen(function*() {
    const signedIn = yield* SubscriptionRef.make("alice")
    const { site, built: made, released, drawn } = app(true)
    const root = document.createElement("main")
    const mounted = yield* built(Layer.provide(WebRouter.layer(site, { root })
      .pipe(Layer.provide(WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/shop/item") }))),
      Layer.merge(Session.fromRef(signedIn), drawsNothing)))
    yield* Effect.promise(() => expect.poll(() => drawn.length).toBe(1))
    yield* SubscriptionRef.set(signedIn, "bob")
    yield* Effect.promise(() => expect.poll(() => made).toEqual([1, 2]))
    yield* Effect.promise(() => expect.poll(() => drawn.length).toBe(2))
    expect(drawn.filter((signal) => !signal.aborted).length).toBe(1)
    expect(released).toEqual([1])
    yield* mounted.close
  })))
