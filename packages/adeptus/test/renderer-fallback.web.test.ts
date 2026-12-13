// @vitest-environment happy-dom
import { Effect, Layer, Option, Schema } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Query, Route, Session } from "../src"
import { Navigation } from "../src/advanced"
import { escapeText, rendererViews, ViewRenderer, type ViewRenderError, type ViewRenderFailed } from "../src/renderer"
import { ServerRouter } from "../src/server"
import { start, WebRouter, type ReadyProps } from "../src/web"
import { testCache } from "./support/defaults"
import { routerOf } from "./support/router"
import { DocumentShell, served } from "./support/served"

// Intentionally understands a single family. Delegating either a built-in fallback
// or a template to this renderer would fail the test.
const text = rendererViews<string>("test/plain-text")
const views = Layer.succeed(ViewRenderer, {
  mount: (view, props) => {
    const heading = props.document.createElement("h2")
    heading.textContent = Option.getOrThrow(text.get(view, props))
    return heading
  },
  render: (view, props) => Effect.succeedSome({
    html: `<h2>${escapeText(Option.getOrThrow(text.get(view, props)))}</h2>`, regions: [],
  }),
})

const title = Query.define("test/plain-title", { success: Schema.String, fetch: () => Effect.succeed("Welcome") })
const problem = Query.define("test/plain-problem", { success: Schema.String, error: Schema.String, fetch: () => Effect.fail("missing") })
const home = Route.define({ id: "home", query: () => Route.query(title, {}) })
const fail = Route.define({ id: "fail", query: () => Route.query(problem, {}) })
const slow = Route.define({ id: "slow", load: () => Effect.never })
const app = WebRouter.define({
  router: routerOf([{ path: "/", route: home }, { path: "/fail", route: fail }, { path: "/slow", route: slow }]),
  pages: {
    home: { views: { ready: text.view<ReadyProps<typeof home>>(({ data }) => data) } },
    fail: { views: { ready: text.view<ReadyProps<typeof fail>>(({ data }) => data) } },
    slow: { views: { ready: text.view<ReadyProps<typeof slow>>(() => "done") } },
  },
})

it.each([
  ["/", 200, "Welcome"],
  ["/slow", 200, "Loading…"],
  ["/missing", 404, "Page not found"],
  ["/fail", 500, "This page could not be opened"],
] as const)("renders %s on the server and the client with an independent renderer", async (path, status, message) => {
  expectTypeOf<ViewRenderError>().toEqualTypeOf<ViewRenderFailed>()
  const url = "https://app.test" + path
  const shell = DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>")
  const handle = served(ServerRouter.handler(app, { cache: testCache }), shell)
  const response = await Effect.runPromise(Effect.provide(handle(new Request(url)), Layer.merge(Session.anonymous, views)))
  expect(response.status).toBe(status)
  const doc = new DOMParser().parseFromString(await response.text(), "text/html")
  expect(doc.querySelector("main")?.textContent).toContain(message)
  const root = document.createElement("main")
  const running = await start(app, { root, views, navigation: Navigation.layerMemory(url) })
  try {
    await expect.poll(() => root.textContent).toContain(message)
    if (path === "/fail") expect(root.querySelector("button")?.textContent).toBe("Try again")
    if (path === "/slow") expect(root.querySelector('[role="status"]')?.getAttribute("aria-busy")).toBe("true")
  } finally {
    await running.dispose()
  }
})
