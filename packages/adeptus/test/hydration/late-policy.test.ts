import { Deferred, Effect, Schema, SchemaGetter, SchemaIssue } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, ResourceDelivery, Route } from "../../src"
import { ServerRouter } from "../../src/server"
import { LateEntry, ServerPayload } from "../../src/internal"
import { Page, WebRouter } from "../../src/web"
import { memoryCache } from "../support/defaults"
import { headless } from "../support/headless"
import { payloadText } from "../support/html"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

const shell = DocumentShell.layer("<main><!--router-view--></main><!--router-tail-->")
const request = () => new Request("https://example.test/")
const title = Query.define("policies/title", { success: Schema.String, fetch: () => Effect.succeed("Summary") })
const branches = { loading: () => "waiting", ready: (value: string) => value, error: () => "error" }
const decodeLate = Schema.decodeUnknownSync(Schema.fromJsonString(LateEntry))
const frames = (html: string) =>
  [...html.matchAll(/<script type="application\/json" data-router-late[^>]*>(.*?)<\/script>/gs)].map((match) =>
    decodeLate(match[1]),
  )

it("accepts only the three delivery modes and normalizes the default", () => {
  const accepts = Schema.is(ResourceDelivery)
  expect(accepts("auto")).toBe(true)
  expect(accepts("client")).toBe(true)
  expect(accepts("hydrate-no-store")).toBe(true)
  expect(accepts("once")).toBe(false)
  expect(accepts(undefined)).toBe(false)
  expect(accepts({ delivery: "client" })).toBe(false)
  expect(Route.query(title, {}).delivery).toBe("auto")
  expect(Route.query(title, {}, { delivery: "auto" }).delivery).toBe("auto")
})

it.effect.each(["auto", "client"] as const)("prepares each %s resource only on its reading side", (delivery) =>
  Effect.gen(function* () {
    let encodes = 0
    let fetches = 0
    const term = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((value) => value),
        encode: SchemaGetter.transformEffect((value) =>
          Effect.suspend(() => {
            encodes++
            return encodes === 3
              ? Effect.fail(new SchemaIssue.InvalidValue({ message: "unexpected re-encoding" }))
              : Effect.succeed(value)
          }),
        ),
      }),
    )
    const detail = Query.define("policies/detail", {
      args: { term },
      success: Schema.String,
      fetch: () =>
        Effect.sync(() => {
          fetches++
          return "detail-from-server"
        }),
    })
    const route = Route.define({
      id: "report",
      query: () => Route.query(title, {}),
      resources: () => ({ detail: Route.query(detail, { term: "ok" }, { delivery }) }),
    })
    const ready = Page.template(route, (page, ui) => ui.el("div", {}, ui.stream(page.resources.detail, branches)))
    const app = WebRouter.define({ router: routerOf([{ path: "/", route }]), pages: { report: { views: { ready } } } })
    const handle = served(ServerRouter.handler(app, { cache: memoryCache }), shell)
    const response = yield* Effect.provide(handle(request()), headless)
    const html = yield* Effect.promise(() => response.text())
    expect(response.status).toBe(200)
    expect({ encodes, fetches, shipped: html.includes("detail-from-server") }).toEqual(
      delivery === "client" ? { encodes: 0, fetches: 0, shipped: false } : { encodes: 1, fetches: 1, shipped: true },
    )
  }),
)

it.effect(
  "finishes the document with a loading region without starting, requiring or reserving the client service",
  () =>
    Effect.gen(function* () {
      class Local extends Query.Service<Local>()("policies/local", { success: Schema.String }) {}
      const route = Route.define({
        id: "client",
        query: () => Route.query(title, {}),
        resources: () => ({ local: Route.query(Local, {}, { delivery: "client" }) }),
      })
      const ready = Page.template(route, (page, ui) => ui.el("div", {}, ui.stream(page.resources.local, branches)))
      const app = WebRouter.define({
        router: routerOf([{ path: "/", route }]),
        pages: { client: { views: { ready } } },
      })
      const handle = served(ServerRouter.handler(app, { cache: memoryCache }), shell)
      const response = yield* Effect.provide(handle(request()), headless)
      const html = yield* Effect.promise(() => response.text())
      expect(html).toContain('data-router-state="Loading"')
      expect(html).toContain("waiting")
      expect(html).not.toContain("policies/local")
      expect(html).not.toContain("__adeptusLate")
      expect(frames(html)).toEqual([])
      expect(Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(payloadText(html)).pending).toEqual([])
    }),
)

it("releases a mixed key without its value while unrelated work is still pending", async () => {
  const gate = Effect.runSync(Deferred.make<void>())
  let calls = 0
  const privateRead = Query.define("policies/private", {
    success: Schema.String,
    fetch: (_, { respond }) =>
      Effect.sync(() => {
        calls++
        respond(new Headers({ "cache-control": "no-store" }))
        return "restricted-data"
      }),
  })
  const other = Query.define("policies/other", {
    success: Schema.String,
    fetch: () => Effect.as(Deferred.await(gate), "unrelated"),
  })
  const route = Route.define({
    id: "mixed",
    query: () => Route.query(title, {}),
    resources: () => ({
      explicitlyAllowed: Route.query(privateRead, {}, { delivery: "hydrate-no-store" }),
      ordinary: Route.query(privateRead, {}, { delivery: "auto" }),
      other: Route.query(other, {}),
    }),
  })
  const ready = Page.template(route, ({ resources }, ui) =>
    ui.el(
      "div",
      {},
      ui.stream(resources.explicitlyAllowed, branches),
      ui.stream(resources.ordinary, branches),
      ui.stream(resources.other, branches),
    ),
  )
  const app = WebRouter.define({ router: routerOf([{ path: "/", route }]), pages: { mixed: { views: { ready } } } })
  const nonce = "c3RyZWFt"
  const handle = served(ServerRouter.handler(app, { cache: memoryCache, scriptNonce: () => nonce }), shell)
  const response = await Effect.runPromise(Effect.provide(handle(request()), headless))
  const chunks = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  try {
    let html = ""
    while (!frames(html).length) {
      const chunk = await chunks.read()
      expect(chunk.done).toBe(false)
      html += chunk.value
    }
    expect(calls).toBe(1)
    expect(frames(html)).toMatchObject([
      {
        serverMillis: expect.any(Number),
        entry: { query: "policies/private", result: { _tag: "Omitted", reason: "no-store" } },
      },
    ])
    expect(html).not.toContain("restricted-data")
    expect(html).not.toContain("<template data-router-patch")
    expect(html).toContain(`data-router-late nonce="${nonce}"`)
    expect(html).toContain(`</script><script nonce="${nonce}">self.__adeptusLate.take(document.currentScript)</script>`)
    expect(html).not.toContain("self.__adeptusLate.end()")
    await Effect.runPromise(Deferred.succeed(gate, undefined))
    for (let chunk = await chunks.read(); !chunk.done; chunk = await chunks.read()) html += chunk.value
    expect(html).toContain(`<script nonce="${nonce}">self.__adeptusLate.end()</script>`)
    expect(frames(html)[1].entry.result).toEqual({ _tag: "Success", value: "unrelated" })
    expect(html).not.toContain("restricted-data")
  } finally {
    await Effect.runPromise(Deferred.succeed(gate, undefined))
    await chunks.cancel()
  }
})

it.effect("reports codec failure separately even for a no-store resource with explicit disclosure", () =>
  Effect.gen(function* () {
    const restricted = Query.define("policies/broken", {
      success: Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform((value) => value),
          encode: SchemaGetter.forbiddenEncoding,
        }),
      ),
      fetch: (_, { respond }) =>
        Effect.sync(() => {
          respond(new Headers({ "cache-control": "no-store" }))
          return "unencodable-content"
        }),
    })
    const route = Route.define({
      id: "broken",
      query: () => Route.query(title, {}),
      resources: () => ({ value: Route.query(restricted, {}, { delivery: "hydrate-no-store" }) }),
    })
    const ready = Page.template(route, (page, ui) => ui.el("div", {}, ui.stream(page.resources.value, branches)))
    const app = WebRouter.define({ router: routerOf([{ path: "/", route }]), pages: { broken: { views: { ready } } } })
    const handle = served(ServerRouter.handler(app, { cache: memoryCache }), shell)
    const response = yield* Effect.provide(handle(request()), headless)
    const html = yield* Effect.promise(() => response.text())
    expect(html).not.toContain("unencodable-content")
    expect(html).not.toContain("<template data-router-patch")
    expect(frames(html)[0].entry.result).toEqual({ _tag: "Omitted", reason: "encode" })
  }),
)
