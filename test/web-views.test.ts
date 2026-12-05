// @vitest-environment happy-dom
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Navigation, Route, Router, Store } from "../src/router"
import { Outlet, Views } from "../src/router/web"

const text = (value: string) => document.createTextNode(value)

const frames: Array<Node> = []
let open: () => void = () => undefined
const gate = new Promise<void>((resolve) => (open = resolve))
const page = Route.define("/p", {
  id: "page",
  load: () => Effect.as(Effect.promise(() => gate), "atlas"),
})
const views = Views.make<typeof page>({
  page: {
    view: {
      layout: () => {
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
})

it("draws the route's layout once around its loading and ready states", () =>
  Effect.runPromise(
    Effect.gen(function*() {
      const router = yield* Router.make({ routes: [page] })
      const host = document.createElement("main")
      yield* Outlet.mount(router, host, views, {
        notFound: () => text("404"),
        errorView: () => text("error"),
        loadingView: () => text("…"),
      })
      expect(router.snapshot().screen._tag).toBe("Loading")
      expect(host.querySelector(".frame [data-router-slot]")?.textContent).toBe("cargando")
      open()
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      expect(host.querySelector(".frame [data-router-slot]")?.textContent).toBe("ATLAS")
      // One frame for both states: the loading screen's frame is the ready one's.
      expect(frames.length).toBe(1)
      expect(host.firstChild).toBe(frames[0])
    }).pipe(Effect.scoped, Effect.provide(Store.layerMemory), Effect.provide(Navigation.layerMemory("https://app.test/p"))),
  ))
