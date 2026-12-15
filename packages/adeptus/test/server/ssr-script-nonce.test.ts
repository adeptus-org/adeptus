import { Deferred, Effect, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { DocumentShell, ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { parseHTML } from "../support/html"
import { routerOf } from "../support/router"
import { served } from "../support/served"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"

const marker = "__ROUTER_NONCE__"
const template = `<!doctype html><html><head><script type="module" nonce="${marker}" src="/app.js"></script></head>
<body><main id="view"><!--router-view--></main><!--router-tail--></body></html>`

function application() {
  const gate = Effect.runSync(Deferred.make<void>())
  const data = Query.define("nonce/initial", { success: Schema.String, fetch: () => Effect.succeed(marker) })
  const late = Query.define("nonce/late", {
    success: Schema.String,
    fetch: () => Effect.as(Deferred.await(gate), marker),
  })
  const route = Route.define({
    id: "home",
    query: () => Route.query(data, {}),
    resources: () => ({ value: Route.query(late, {}) }),
  })
  const ready = Page.template(route, (page, ui) =>
    ui.el(
      "section",
      {},
      ui.el("h1", {}, page.data),
      ui.stream(page.resources.value, {
        loading: () => "waiting",
        ready: (value) => ui.el("b", {}, value),
        error: () => "failed",
      }),
    ),
  )
  const app = WebRouter.define({ router: routerOf([{ path: "/", route }]), pages: { home: { views: { ready } } } })
  return { app, gate }
}

it.effect.each(["marked", "parsed"])("writes one request nonce throughout the %s shell and stream", (kind) =>
  Effect.gen(function* () {
    const { app, gate } = application()
    const shell =
      kind === "marked" ? DocumentShell.layer(template) : DocumentShell.layerDom({ template, parse: parseHTML })
    const handle = served(ServerRouter.handler(app, { cache: testCache, scriptNonce: true }), shell)
    const render = () => Effect.provide(handle(new Request("https://fixture.test/")), headless)
    const responses = yield* Effect.all([render(), render()], { concurrency: "unbounded" })
    yield* Deferred.succeed(gate, undefined)
    const nonces = yield* Effect.forEach(
      responses,
      (response) =>
        Effect.gen(function* () {
          const nonce = response.headers
            .get("content-security-policy")
            ?.match(/^script-src 'nonce-([A-Za-z0-9+/]+)'; object-src 'none'; base-uri 'none'$/)?.[1]
          // A document also refuses content sniffing and keeps its path out of other origins' Referer.
          expect(response.headers.get("x-content-type-options")).toBe("nosniff")
          expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin")
          expect(nonce).toBeTruthy()
          const html = yield* Effect.promise(() => response.text())
          const { document } = parseHTML(html)
          expect(document.querySelector("h1")?.textContent).toBe(marker)
          expect(document.querySelector("[data-router-late]")?.textContent).toContain(marker)
          for (const script of document.querySelectorAll("script")) expect(script.getAttribute("nonce")).toBe(nonce)
          expect(html).toContain(".take(document.currentScript)")
          expect(html).toContain(".end()")
          if (kind === "marked") {
            expect(html).toContain("data-router-patch=")
            expect(html).toContain(".patch(document.currentScript.previousElementSibling)")
          }
          return nonce
        }),
      { concurrency: "unbounded" },
    )
    expect(nonces[0]).not.toBe(nonces[1])
  }),
)

it.effect("shares the supplied nonce with custom response headers and the completed error page", () =>
  Effect.gen(function* () {
    const { app } = application()
    const handle = served(
      ServerRouter.handler(app, {
        cache: testCache,
        scriptNonce: () => "YW55LXRydXN0ZWQtbWlkZGxld2FyZQ==",
        headers: (_, nonce) => ({ "content-security-policy": `script-src 'nonce-${nonce}'; object-src 'none'` }),
      }),
      DocumentShell.layer(template),
    )
    const response = yield* Effect.provide(handle(new Request("https://fixture.test/missing")), headless)
    expect(response.status).toBe(404)
    const { document } = parseHTML(yield* Effect.promise(() => response.text()))
    expect(response.headers.get("content-security-policy")).toBe(
      "script-src 'nonce-YW55LXRydXN0ZWQtbWlkZGxld2FyZQ=='; object-src 'none'",
    )
    expect(document.querySelector('script[type="module"]')?.getAttribute("nonce")).toBe(
      "YW55LXRydXN0ZWQtbWlkZGxld2FyZQ==",
    )
  }),
)
