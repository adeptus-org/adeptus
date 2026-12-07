// @vitest-environment happy-dom
// Each web router keeps its own store: two mounted in one graph (one MemoMap) never
// read each other's entries.
import { Effect, Layer } from "effect"
import { expect, it } from "vitest"
import { Route } from "../src/router"
import { Navigation } from "../src/router/advanced"
import { Page, WebRouter } from "../src/router/web"

const mount = (text: string, root: HTMLElement) => {
  const home = Route.define("/", { id: "home", load: () => Effect.succeed(text) })
  return WebRouter.layer({
    routes: [home],
    pages: [Page.of(home, { views: { ready: (props) => document.createTextNode(props.data) } })],
    root,
    navigation: Navigation.layerMemory("https://app.test/"),
    storage: "memory",
  })
}

it("two web routers built over one MemoMap each read from a store of their own", () =>
  Effect.runPromise(Effect.gen(function*() {
    const one = document.createElement("main")
    const two = document.createElement("main")
    const memo = yield* Layer.makeMemoMap
    const scope = yield* Effect.scope
    yield* Layer.buildWithMemoMap(mount("uno", one), memo, scope)
    yield* Layer.buildWithMemoMap(mount("dos", two), memo, scope)
    yield* Effect.sleep("20 millis")
    expect([one.textContent, two.textContent]).toEqual(["uno", "dos"])
  }).pipe(Effect.scoped)))
