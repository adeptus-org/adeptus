// @vitest-environment happy-dom
import { Effect, Exit, Layer, Scope } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { WebRouter } from "../../src/web"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const text = (value: string) => document.createTextNode(value)

const frames: Array<Node> = []
let open: () => void = () => undefined
const gate = new Promise<void>((resolve) => (open = resolve))
const page = Route.define({
  id: "page",
  load: () =>
    Effect.as(
      Effect.promise(() => gate),
      "atlas",
    ),
})
const site = WebRouter.define({
  router: routerOf([{ path: "/p", route: page }]),
  pages: {
    page: {
      views: {
        frame: () => {
          const frame = document.createElement("article")
          frame.className = "frame"
          const slot = document.createElement("div")
          slot.dataset.routerSlot = ""
          frame.append(slot)
          frames.push(frame)
          return frame
        },
        loading: () => text("cargando"),
        ready: (props) => text(props.data.toUpperCase()),
      },
    },
  },
})

it("draws the route's frame once around its loading and ready states, and takes it out when its scope closes", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const host = document.createElement("main")
        const scope = yield* Scope.make()
        const built = yield* Layer.buildWithScope(
          WebRouter.layer(site, { root: host }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/p") }),
            ),
          ),
          scope,
        )
        const router = yield* wholeRouter(site.router).pipe(Effect.provide(built))
        expect(router.snapshot().screen._tag).toBe("Loading")
        expect(host.querySelector(".frame [data-router-slot]")?.textContent).toBe("cargando")
        open()
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
        expect(host.querySelector(".frame [data-router-slot]")?.textContent).toBe("ATLAS")
        // One frame for both states: the loading screen's frame is the ready one's.
        expect(frames.length).toBe(1)
        expect(host.firstChild).toBe(frames[0])

        // Closed: the outlet is unmounted, and nothing the router publishes reaches it.
        yield* Scope.close(scope, Exit.void)
        expect(host.childNodes.length).toBe(0)
        expect(host.dataset.route).toBeUndefined()
      }),
      headless,
    ),
  ))
