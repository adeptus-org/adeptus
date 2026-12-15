// @vitest-environment happy-dom
// A page kept across another search, in a document: its frame is drawn again with it.
import { Effect, Exit, Layer, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { WebRouter } from "../../src/web"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

it("a page kept across another search redraws its frame with it, and stays as it was", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const board = Route.define({
          id: "board",
          search: Schema.Struct({ tab: Schema.optional(Schema.String) }),
          // One entry for every tab: the page is the same screen.
          key: () => "board",
          load: () => Effect.succeed("board"),
        })
        const inputs: Array<HTMLInputElement> = []
        const site = WebRouter.define({
          router: routerOf([{ path: "/board", route: board }]),
          pages: {
            board: {
              views: {
                frame: (props) => {
                  const frame = document.createElement("section")
                  frame.className = "frame"
                  const tab = document.createElement("h1")
                  tab.textContent = `tab ${props.search.tab ?? "none"}`
                  const slot = document.createElement("div")
                  slot.dataset.routerSlot = ""
                  frame.append(tab, slot)
                  return frame
                },
                ready: () => {
                  const input = document.createElement("input")
                  inputs.push(input)
                  return input
                },
              },
            },
          },
        })
        const host = document.createElement("main")
        document.body.append(host)
        const scope = yield* Scope.make()
        const built = yield* Layer.buildWithScope(
          WebRouter.layer(site, { root: host }).pipe(
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/board?tab=a"),
              }),
            ),
          ),
          scope,
        )
        const router = yield* wholeRouter(site.router).pipe(Effect.provide(built))
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
        expect(host.querySelector(".frame h1")?.textContent).toBe("tab a")
        const input = inputs[0]!
        input.value = "typed"
        input.focus()
        yield* router.navigate("/board?tab=b")
        expect(host.querySelector(".frame h1")?.textContent).toBe("tab b")
        // The page is the same node, with what was typed in it and the focus.
        expect(inputs.length).toBe(1)
        expect(host.querySelector(".frame [data-router-slot] input")).toBe(input)
        expect(input.value).toBe("typed")
        expect(document.activeElement).toBe(input)
        yield* Scope.close(scope, Exit.void)
        host.remove()
      }),
      headless,
    ),
  ))
