// @vitest-environment happy-dom
import { Context, Effect } from "effect"
import { Route, Router } from "@adeptus/core"
import * as Navigation from "@adeptus/core/navigation"
import { Page, WebRouter, start } from "@adeptus/core/web"
import { expect, it } from "vitest"
import { Button, resolvePart } from "../src/index"

const home = Route.define({ id: "home", load: () => Effect.void })
class Site extends Router.Service<Site>()("test/ui/Site", Route.tree([{ path: "/", route: home }])) {}

it("mounts both refs on the same element and releases them with the page", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const button = yield* Button.make({ id: "button-1" })
        const { part } = resolvePart(button, "root")
        const touched: Array<string> = []
        const author = Page.ref<HTMLButtonElement, { readonly name: string }>()((element, { name }) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              expect(part.el).toBe(element)
              touched.push(name)
            }),
            () =>
              Effect.sync(() => {
                touched.push("released")
              }),
          ),
        )
        const draw = (ui: Page.TemplateUI) =>
          Button.Root(ui, button, { attrs: { ref: author({ name: "mounted" }) } }, "Test")
        const site = WebRouter.define({
          router: Site,
          pages: { home: { views: { ready: Page.template(home, (_, ui) => draw(ui)) } } },
        })
        const root = document.createElement("main")
        document.body.append(root)
        yield* Effect.addFinalizer(() => Effect.sync(() => root.remove()))
        const app = yield* Effect.promise(() =>
          start(site, { root, navigation: Navigation.layerMemory("https://app.test/") }),
        )
        try {
          yield* Effect.promise(() => expect.poll(() => touched).toEqual(["mounted"]))
          expect(root.querySelector("button")).toBe(part.el)
          const ui = Page.ui(Context.empty())
          expect(draw(ui).attrs.ref?.definition).toBe(draw(ui).attrs.ref?.definition)
        } finally {
          yield* Effect.promise(() => app.dispose())
        }
        expect(touched).toEqual(["mounted", "released"])
        expect(part.el).toBeUndefined()
      }),
    ),
  ))
