import { Context, Effect, Layer, Option, Schema } from "effect"
import { expect, expectTypeOf, it, vi } from "vitest"
import { FormAction, Query, Route, Session } from "../../src"
import { createServerEntry, CurrentRequest, ServerActions, type ServerEntryOptions } from "../../src/server"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"

const origin = "https://app.test"
const shell = "<html><body><!--router-view--><!--router-tail--></body></html>"
class Name extends Query.Service<Name>()("entry/Name", {
  args: { id: Schema.NumberFromString },
  success: Schema.String,
  error: Schema.String.annotate({ httpApiStatus: 404 }),
}) {}
class Total extends Query.Service<Total>()("entry/Total", { success: Schema.Number, error: Schema.Number }) {}
class Writes extends Context.Service<Writes, string>()("entry/Writes") {}
const name = Query.endpoint(Name, { path: "/lookup/name", onTransportError: () => "offline" })
const total = Query.endpoint(Total, { path: "/lookup/total", onTransportError: () => 0 })
const queries = [name, total]
const form = FormAction.define({
  input: Schema.Struct({ name: Schema.String.check(Schema.isMinLength(2)) }),
  success: Schema.String,
  error: Schema.Never,
})
const home = Route.define({
  id: "home",
  query: () => Route.query(Name, { id: 1 }),
  actions: ({ action }) => ({ save: action({ ...form }) }),
})
const app = WebRouter.define({
  router: routerOf([{ path: "/", route: home }]),
  pages: {
    home: {
      views: {
        ready: Page.template(home, (page, { el }) =>
          el(
            "form",
            { method: "post" },
            el("input", { name: "name", value: page.data }),
            el("button", { name: "intent", value: "save" }, "Save"),
          ),
        ),
      },
    },
  },
})
const actions = [
  ServerActions.bind(home, "save", form, () => Effect.map(Writes, (value) => value), { fields: ["name"] }),
]
const user = Effect.gen(function* () {
  const request = Option.getOrThrow(yield* CurrentRequest)
  return request.headers.get("x-user") ?? "guest"
})
const read = Name.toLayer(({ id }) => (id === 0 ? Effect.fail("unknown") : Effect.map(user, (name) => name + id)))
const services = Layer.mergeAll(
  read,
  Total.toLayer(() => Effect.succeed(3)),
  Layer.effect(Writes, user),
)
const request = (path: string, account = "a", method = "GET") =>
  new Request(origin + path, { method, headers: { "x-user": account } })
const lookup = (id: number) => "/lookup/name?" + new URLSearchParams({ args: JSON.stringify({ id: String(id) }) })

it("renders a template page with no application wiring", async () => {
  const route = Route.define({ id: "welcome" })
  const site = WebRouter.define({
    router: routerOf([{ path: "/", route }]),
    pages: { welcome: { views: { ready: Page.template(route, (_, ui) => ui.el("h1", {}, "Welcome")) } } },
  })
  const entry = createServerEntry(site)
  const response = await entry.render(request("/"), shell)
  expect(await response.text()).toContain(">Welcome</h1>")
  expect(response.headers.has("content-security-policy")).toBe(false)
  expect(entry.handleRequest(request("/", "a", "POST"))).toBeUndefined()
})

it("infers all query and action services from the declarations", () => {
  const client = Query.client(queries)
  expectTypeOf<Layer.Success<typeof client>>().toEqualTypeOf<Name | Total>()
  const options = {
    queries,
    actions,
    requestLayer: () => services,
  } satisfies ServerEntryOptions<typeof app, typeof queries, typeof actions>
  createServerEntry(app, options)
})

it("dispatches exact queries before HTTP routes, then falls through to the app outside their prefixes", async () => {
  const routes = HttpRouter.add("POST", "/lookup/feed", HttpServerResponse.text("POST"))
  const entry = createServerEntry(app, {
    routes,
    apiPrefixes: ["/lookup"],
    queries,
    actions,
    requestLayer: () => services,
  })
  expect(entry.apiPrefixes).toEqual(["/lookup/name", "/lookup/total", "/lookup"])
  expect(await (await entry.handleRequest(request(lookup(2))))?.json()).toBe("a2")
  expect(await (await entry.handleRequest(request("/lookup/feed", "a", "POST")))?.text()).toBe("POST")
  expect(entry.handleRequest(request("/lookup-other"))).toBeUndefined()
  const post = new Request(origin, {
    method: "POST",
    headers: { origin, accept: "application/vnd.adeptus.action+json" },
    body: new URLSearchParams({ intent: "save", name: "Ada" }),
  })
  expect(await (await entry.handleRequest(post))?.json()).toEqual({ _tag: "Success", value: "guest" })
  await entry.dispose()
})

it("rejects duplicate bindings", () => {
  expect(() => createServerEntry(app, { queries: [name, name], requestLayer: () => read })).toThrow(
    /more than one binding/,
  )
  expect(() => Query.client([name, name])).toThrow(/more than one binding/)
})

// These functions exercise the compile-time requirements only.
export function missingServices() {
  // @ts-expect-error The page reads Name.
  createServerEntry(app)
  // @ts-expect-error Total is required even when no page reads it.
  createServerEntry(app, { queries, requestLayer: () => read })
  // @ts-expect-error The registered form needs Writes.
  createServerEntry(app, { actions, requestLayer: () => read })
  // @ts-expect-error An unprovided service remains in the layer's inputs.
  createServerEntry(app, { requestLayer: () => Name.toLayer(() => Effect.map(Writes, (value) => value)) })
}

it("serves documents, query HTTP and form POSTs with separate request layers", async () => {
  const close = vi.fn()
  const entry = createServerEntry(app, {
    queries,
    actions,
    requestLayer: (request) =>
      Layer.mergeAll(
        services,
        Session.fixed(request.headers.get("x-user") ?? "guest"),
        Layer.effectDiscard(
          Effect.addFinalizer(() =>
            Effect.sync(() => {
              close()
            }),
          ),
        ),
      ),
    headers: () => ({ "x-document": "yes" }),
    scriptNonce: true,
  })
  expect(entry.apiPrefixes).toEqual(["/lookup/name", "/lookup/total"])
  expect(entry.handleRequest(request("/"))).toBeUndefined()
  expect(entry.handleRequest(request("/lookup/name/other"))).toBeUndefined()
  const document = await entry.render(request("/"), shell)
  expect(document.headers.get("x-document")).toBe("yes")
  expect(document.headers.get("content-security-policy")).toContain("nonce-")
  expect(await document.text()).toContain("a1")
  expect(close).toHaveBeenCalledTimes(1)
  const load = vi.fn()
  const response = await entry.handleRequest(request(lookup(2), "b"), load)
  expect(response?.headers.has("x-document")).toBe(false)
  expect(await response?.json()).toBe("b2")
  expect(close).toHaveBeenCalledTimes(2)
  expect((await entry.handleRequest(request(lookup(0))))?.status).toBe(404)
  expect((await entry.handleRequest(request("/lookup/name")))?.status).toBe(400)
  expect((await entry.handleRequest(request(lookup(2), "b", "HEAD")))?.body).toBeNull()
  expect((await entry.handleRequest(request(lookup(2), "b", "POST")))?.status).toBe(405)
  const post = new Request(origin, {
    method: "POST",
    headers: { origin, "x-user": "c", accept: "application/vnd.adeptus.action+json" },
    body: new URLSearchParams({ intent: "save", name: "Ada" }),
  })
  const submitted = await entry.handleRequest(post, load)
  expect(await submitted?.json()).toEqual({ _tag: "Success", value: "c" })
  expect(close).toHaveBeenCalledTimes(7)
  expect(load).not.toHaveBeenCalled()
})

it("only reports query stages on opted-in reads and preserves the response and cache policy", async () => {
  const options = { queries, actions, requestLayer: () => services, authorizeQuery: () => Effect.void }
  const normal = createServerEntry(app, options)
  const measured = createServerEntry(app, { ...options, queryTimings: true })
  const header = "x-adeptus-query-timing"
  const read = request(lookup(2), "private-reader")
  expect((await measured.handleRequest(read))?.headers.has(header)).toBe(false)
  read.headers.set(header, "1")
  const plain = await normal.handleRequest(read)
  expect(plain?.headers.has(header)).toBe(false)
  const response = await measured.handleRequest(read)
  expect(response?.headers.get("cache-control")).toBe(plain?.headers.get("cache-control"))
  expect(await response?.json()).toBe(await plain?.json())
  const timing = response?.headers.get(header)
  expect(timing).toBeTruthy()
  expect(timing).not.toContain("private-reader")
  for (const phase of ["guard", "validation", "handler", "encode"]) expect(timing).toContain(`"phase":"${phase}"`)
})

it("authorizes each query endpoint before it decodes its arguments or reads", async () => {
  class Viewer extends Context.Service<Viewer, string>()("entry/Viewer") {}
  const reads = vi.fn((id: number) => Effect.succeed("read " + id))
  const entry = createServerEntry(app, {
    queries,
    requestLayer: (request) =>
      Layer.mergeAll(
        Name.toLayer(({ id }) => reads(id)),
        Total.toLayer(() => Effect.succeed(3)),
        Layer.effect(Writes, user),
        Layer.succeed(Viewer, request.headers.get("x-user") ?? "guest"),
      ),
    actions,
    authorizeQuery: () =>
      Effect.flatMap(Viewer, (viewer) => (viewer === "guest" ? Effect.fail("signed out") : Effect.void)),
  })
  const refused = await entry.handleRequest(new Request(origin + lookup(2)))
  expect(refused?.status).toBe(403)
  expect((await entry.handleRequest(new Request(origin + "/lookup/name")))?.status).toBe(403)
  expect(reads).not.toHaveBeenCalled()
  expect(await (await entry.handleRequest(request(lookup(2), "ada")))?.json()).toBe("read 2")
  expect(reads).toHaveBeenCalledOnce()
})

it("serves a retryable native validation page, then redirects to a freshly rendered form", async () => {
  let current = "First"
  const entry = createServerEntry(app, {
    requestLayer: () => Name.toLayer(() => Effect.succeed(current)),
    actions: [
      ServerActions.bind(home, "save", form, ({ input }) => Effect.sync(() => (current = input.name)), {
        fields: ["name"],
      }),
    ],
  })
  const submit = (name: string) =>
    entry.handleRequest(
      new Request(origin + "/?edit=yes", {
        method: "POST",
        headers: { origin, accept: "text/html" },
        body: new URLSearchParams({ intent: "save", name, secret: "never-echo" }),
      }),
    )
  const invalid = await submit("x")
  expect(invalid?.status).toBe(422)
  const html = await invalid?.text()
  expect(html).toContain('name="name" value="x" aria-invalid="true"')
  expect(html).not.toContain("never-echo")
  expect(current).toBe("First")

  const accepted = await submit("Updated")
  expect(accepted?.status).toBe(303)
  expect(accepted?.headers.get("location")).toBe("/?edit=yes")
  const response = await entry.render(request("/?edit=yes"), shell)
  const page = await response.text()
  expect(page).toContain('method="post"')
  expect(page).toContain('value="Updated"')
  expect(page).toContain(">Save</button>")
})
