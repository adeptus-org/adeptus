// A view that throws while the server draws it answers 500: the document is blank until
// the browser draws the screen, which its script and its payload still let it do.
import { Effect, Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Query, Route } from "../../src"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { App, Page } from "../../src/web"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { parseHTML, payloadText } from "../support/html"
import { DocumentShell, served } from "../support/served"

const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))
const script = '<script src="/app.js"></script>'
const marked = DocumentShell.layer(
  `<html><body><main id="view"><!--router-view--></main><!--router-tail-->${script}</body></html>`,
)
const parsed = DocumentShell.layerDom({
  template: `<html><body><main id="view"></main>${script}</body></html>`,
  parse: parseHTML,
})
const text = (): string => {
  throw new Error("the view cannot draw")
}
const broken = (_: unknown, ui: Page.TemplateUI) => ui.el("h1", {}, text())
const loaded = { ssr: true, load: { success: Schema.String, run: () => Effect.succeed("data") } } as const
const Slow = Query.define("test/failed-draw-slow", {
  success: Schema.String,
  fetch: () => Effect.as(Effect.sleep("20 millis"), "late data"),
})
const titled = (page: { readonly data: string }, ui: Page.TemplateUI) => ui.el("h1", {}, page.data)

const app = App.define({
  pages: [
    Page.define({ path: "/", ...loaded, view: titled }),
    Page.define({ path: "/broken", ...loaded, view: broken }),
    Page.define({ path: "/late", ...loaded, resources: () => ({ slow: Route.query(Slow, {}) }), view: broken }),
    Page.define({
      path: "/failed",
      ssr: true,
      load: {
        success: Schema.String,
        error: Schema.String.annotate({ httpApiStatus: 404 }),
        run: () => Effect.fail("absent"),
      },
      view: titled,
      screens: { error: broken },
    }),
    App.layout({
      path: "/shared",
      pages: [Page.define({ path: "/shared/page", ...loaded, view: titled })],
      view: broken,
    }),
  ],
  screens: { notFound: Page.screen(broken) },
})

const shared = "public, max-age=60"
const open = async (path: string, shell: typeof marked, status = () => Option.none<number>()) => {
  const render = served(
    ServerRouter.handler(app, { cache: testCache, status, headers: () => ({ "cache-control": shared }) }),
    shell,
  )
  const response = await Effect.runPromise(
    render(new Request("https://app.test" + path)).pipe(Effect.provide(headless)),
  )
  const html = await response.text()
  return {
    status: response.status,
    cache: response.headers.get("cache-control"),
    html,
    payload: payload(payloadText(html)),
  }
}

describe.each([
  ["marked", marked],
  ["parsed", parsed],
])("a view that throws, in a %s shell", (_, shell) => {
  it.each(["/broken", "/shared/page", "/late", "/failed"])(
    "answers %s with 500, for the browser to draw",
    async (path) => {
      const document = await open(path, shell)
      expect(document).toMatchObject({ status: 500, cache: "private, no-store" })
      expect(document.payload).toMatchObject({ status: 500, rendered: false })
      expect(document.payload.entries.length).toBeGreaterThan(0)
      expect(document.html).toContain(script)
    },
  )

  it("answers 500 whatever the status option says of the screen", async () => {
    const status = () => Option.some(203)
    expect((await open("/broken", shell, status)).status).toBe(500)
    expect((await open("/", shell, status)).status).toBe(203)
  })

  it("leaves a page that draws at 200", async () => {
    const document = await open("/", shell)
    expect(document).toMatchObject({ status: 200, cache: shared, payload: { status: 200, rendered: true } })
  })
})

it("answers an address of no route with 500 when its screen throws", async () => {
  const document = await open("/nowhere", marked)
  expect(document).toMatchObject({
    status: 500,
    cache: "private, no-store",
    payload: { status: 500, screen: "NotFound" },
  })
})
