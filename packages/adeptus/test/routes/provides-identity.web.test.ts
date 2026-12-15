// @vitest-environment happy-dom
// A search change keeps the same level. Switching sessions or route params
// renews it so no view on screen can keep services already released.
import { Context, Effect, Exit, Layer, Schema, Scope, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Session } from "../../src"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import { routerOf, routerIn, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { drawsNothing, headless } from "../support/headless"

class Drawer extends Context.Service<Drawer, { readonly id: number }>()("test/provides-identity/Drawer") {}

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const tab = Schema.Struct({ tab: Schema.optional(Schema.String) })

const app = (provides: boolean) => {
  const built: Array<number> = []
  const released: Array<number> = []
  const drawer = Layer.effect(
    Drawer,
    Effect.acquireRelease(
      Effect.sync(() => {
        built.push(built.length + 1)
        return { id: built.length }
      }),
      (one) =>
        Effect.sync(() => {
          released.push(one.id)
        }),
    ),
  )
  const shop = provides
    ? Route.define({ id: "shop", search: tab, load: () => Effect.void, provides: drawer })
    : Route.define({ id: "shop", search: tab, load: () => Effect.void })
  const item = Route.define({ id: "item", load: () => Effect.succeed("item") })
  // Each drawing of the layout, and whether it was ended.
  const drawn: Array<AbortSignal> = []
  const site = WebRouter.define({
    router: routerOf([{ path: "/shop", layout: shop, children: [{ path: "item", route: item }] }]),
    pages: {
      shop: {
        views: {
          ready: (props) => {
            drawn.push(props.signal)
            const section = props.document.createElement("section")
            section.dataset.routerOutlet = ""
            return section
          },
        },
      },
      item: { views: { ready: (props) => props.document.createTextNode(props.data) } },
    },
  })
  return { site, built, released, drawn }
}

it.each([
  { provides: true, drawings: 1, live: 1, builds: [1], releases: [] },
  { provides: false, drawings: 1, live: 1, builds: [], releases: [] },
])(
  "a new query for the layout: provides $provides, drawn $drawings times",
  ({ provides, drawings, live, builds, releases }) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { site, built: made, released, drawn } = app(provides)
        const mounted = yield* built(
          Layer.provide(
            WebRouter.layer(site, { root: document.createElement("main") }).pipe(
              Layer.provide(
                WebRouter.platform({
                  cache: Caches.memory,
                  navigation: Navigation.layerMemory("https://app.test/shop/item?tab=a"),
                }),
              ),
            ),
            headless,
          ),
        )
        const router = yield* wholeRouter(site.router).pipe(Effect.provide(mounted.context))
        yield* Effect.promise(() => expect.poll(() => drawn.length).toBe(1))
        yield* Effect.exit(router.navigate("/shop/item?tab=b"))
        yield* Effect.promise(() => expect.poll(() => drawn.length).toBe(drawings))
        expect(drawn.filter((signal) => !signal.aborted).length).toBe(live)
        expect(made).toEqual(builds)
        expect(released).toEqual(releases)
        yield* mounted.close
      }),
    ),
)

it("another session: the level is built again, and the layout is drawn again with it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const signedIn = yield* SubscriptionRef.make("alice")
      const { site, built: made, released, drawn } = app(true)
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
          Layer.merge(Session.fromRef(signedIn), drawsNothing),
        ),
      )
      yield* Effect.promise(() => expect.poll(() => drawn.length).toBe(1))
      yield* SubscriptionRef.set(signedIn, "bob")
      yield* Effect.promise(() => expect.poll(() => made).toEqual([1, 2]))
      yield* Effect.promise(() => expect.poll(() => drawn.length).toBe(2))
      expect(drawn.filter((signal) => !signal.aborted).length).toBe(1)
      expect(released).toEqual([1])
      yield* mounted.close
    }),
  ))

it("a page Layer follows decoded params even when the data query stays the same", async () => {
  const released: Array<number> = []
  let serial = 0
  const data = Query.define("test/provides-identity/item", { success: Schema.Null, fetch: () => Effect.succeed(null) })
  const item = Route.define({
    id: "item",
    search: tab,
    params: Schema.Struct({ id: Schema.NumberFromString }),
    provides: ({ params }) =>
      Layer.effect(
        Drawer,
        Effect.acquireRelease(
          Effect.sync(() => {
            expect(params.id).toBe(++serial)
            return { id: params.id }
          }),
          ({ id }) =>
            Effect.sync(() => {
              released.push(id)
            }),
        ),
      ),
    query: () => Route.query(data, {}),
  })
  const contents = Page.component({ uses: { drawer: Drawer } }, (_props, { drawer }, ui) =>
    ui.el("span", {}, String(drawer.id)),
  )
  const site = WebRouter.define({
    router: routerOf([{ path: "/:id", route: item }]),
    pages: { item: { views: { ready: Page.template(item, (_, ui) => contents(ui, {})) } } },
  })
  const root = document.createElement("main")
  const mounted = await Effect.runPromise(
    built(
      WebRouter.layer(site, { root }).pipe(
        Layer.provide(
          WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/1?tab=a") }),
        ),
        Layer.provide(headless),
      ),
    ),
  )
  try {
    const router = routerIn(mounted.context, site.router)
    await Effect.runPromise(router.firstScreen)
    expect(root.textContent).toBe("1")
    const original = root.querySelector("span")
    await Effect.runPromise(router.navigate("/1?tab=b"))
    expect(root.querySelector("span")).toBe(original)
    expect(root.textContent).toBe("1")
    expect(released).toEqual([])
    expect(serial).toBe(1)
    await Effect.runPromise(router.navigate("/2?tab=b"))
    expect(root.textContent).toBe("2")
    expect(released).toEqual([1])
  } finally {
    await Effect.runPromise(mounted.close)
  }
  expect(released).toEqual([1, 2])
})
