// The router and its views with no DOM at all: a host whose views return plain
// objects, the history in memory, and nothing else of the browser. What makes a host
// is only what `renderer/view/View` asks (`Host`, `ViewTools<H>`), so another one
// (a test's here, a native one elsewhere) plugs in beside the DOM's.
import { Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"
import { node, objectOutlet, objectViews } from "../support/objectHost"
import type { ObjectNode } from "../support/objectHost"

const shell = Route.define({ id: "shell", load: () => Effect.succeed("Shop") })
const home = Route.define({ id: "home", load: () => Effect.succeed(["kettle", "teapot"]) })
const item = Route.define({
  id: "item",
  params: Schema.Struct({ id: Schema.String }),
  load: ({ params }) => Effect.succeed({ name: params.id, price: params.id.length }),
})
const tree = Route.tree([
  {
    path: "/",
    layout: shell,
    children: [
      { path: "home", route: home },
      { path: "item/:id", route: item },
    ],
  },
])

const views = objectViews(tree, {
  shell: { view: { ready: (props) => node("app", node("title", props.data), props.child) } },
  home: { view: { ready: (props) => node("list", ...props.data.map((name) => node("row", name))) } },
  item: {
    view: { ready: (props) => node("detail", node("name", props.data.name), node("price", String(props.data.price))) },
  },
})

/** The tree as text, to compare at a glance. */
const said = (at: ObjectNode): string =>
  at.tag === "text" ? (at.text ?? "") : `${at.tag}(${at.children.map(said).join(" ")})`

it("draws the router's screens with a host that has no DOM", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      // No browser here: this file runs in Node, with no document to fall back on.
      expect(Reflect.has(globalThis, "document")).toBe(false)
      const memory = yield* Navigation.makeMemory("https://host.test/home")
      const router = yield* Router.make({ routes: tree }).pipe(
        Effect.provideService(Navigation.Navigation, memory.backend),
      )
      const draw = yield* objectOutlet(router, views)

      yield* router.firstScreen
      expect(said(draw())).toBe("app(title(Shop) list(row(kettle) row(teapot)))")

      yield* router.navigate("/item/teapot")
      expect(said(draw())).toBe("app(title(Shop) detail(name(teapot) price(6)))")
      expect(memory.entries()).toEqual(["/home", "/item/teapot"])

      yield* router.navigate("/home")
      expect(said(draw())).toBe("app(title(Shop) list(row(kettle) row(teapot)))")
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))

it("types a view by its host: an object host's view returns its node, not a DOM one", () => {
  void objectViews(tree, {
    // @ts-expect-error A view of this host returns an `ObjectNode`, so a string is refused.
    shell: { view: { ready: () => "app" } },
    home: { view: { ready: () => node("x") } },
    item: { view: { ready: () => node("y") } },
  })
  void objectViews(tree, {
    // @ts-expect-error This host gives no `document`: that is the DOM host's tool.
    shell: { view: { ready: (props) => node(props.document.title) } },
    home: { view: { ready: () => node("x") } },
    item: { view: { ready: () => node("y") } },
  })
})
