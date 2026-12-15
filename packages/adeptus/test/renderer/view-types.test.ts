// @vitest-environment happy-dom
import { Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { Dom, Outlet, Views } from "../../src/web/advanced"
import { valueQuery } from "../support/value-query"
import { dom } from "../../src/web"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

// The types, checked: the named view asks for more than the loader returns.
interface Project {
  title?: string
}
const readProject: Effect.Effect<Project> = Effect.succeed({})
const renderTitle = (props: { data: { title: string } }): Node =>
  document.createTextNode(props.data.title.toUpperCase())
it("tsc refuses a view named for an incompatible route", () => {
  const project = Route.define({ id: "project", load: () => readProject })
  // @ts-expect-error The loader may return a project without a title.
  Views.make(Route.tree([{ path: "/", route: project }]), { project: { view: { ready: renderTitle } } })
})

it("a layout receives the resource its own view is guaranteed by its types", () => {
  const renders: string[] = []
  const child = Route.define({ id: "c", load: () => Effect.succeed("c") })
  const label = valueQuery("review/views/label", Schema.String, Effect.succeed("padre"))
  const layout = Route.define({
    id: "p",
    load: () => Effect.succeed("p"),
    resources: () => ({ label: Route.query(label.query, {}) }),
  })
  const tree = Route.tree([{ path: "/p", layout, children: [{ path: "c", route: child }] }])
  const views = Views.make(tree, {
    c: { view: { ready: () => document.createTextNode("c") } },
    p: {
      view: {
        ready: (props) => {
          renders.push(props.resources.label._tag)
          const frame = document.createElement("div")
          frame.append(document.createElement("section"))
          frame.firstElementChild!.setAttribute("data-router-outlet", "")
          return frame
        },
      },
    },
  })
  return Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({ routes: tree }).pipe(Effect.provide(label.layer))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      yield* Outlet.mount(router, document.createElement("main"), views, {
        loadingView: dom(() => document.createTextNode("…")),
        errorView: dom(() => document.createTextNode("error")),
        notFound: dom(() => document.createTextNode("404")),
      }).pipe(Effect.provide(Dom.layer({ document, base: () => new URL("https://app.test/") })))
      expect(renders[0]).toBeDefined()
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(layerMemory, headless)),
      Effect.provide(Navigation.layerMemory("https://app.test/p/c")),
    ),
  )
})
