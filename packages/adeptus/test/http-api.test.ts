import { Effect, Layer, Match, Option, Schema, Stream } from "effect"
import { FetchHttpClient, HttpRouter, HttpServer, HttpServerResponse } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiClient, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { expect, it, onTestFinished, vi } from "vitest"
import { Query, Route } from "../src"
import { Store } from "../src/advanced"
import { fromHttpApi, withFetchOptions } from "../src/http"
import { mount } from "../src/server/http"
import { layerMemory } from "./support/defaults"

class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.String }) {}
const Report = Schema.Struct({ id: Schema.String })
const params = { id: Schema.String }
const reports = HttpApi.make("files").add(HttpApiGroup.make("reports").add(
  HttpApiEndpoint.get("read", "/api/reports/:id", {
    params, success: Report, error: Missing.pipe(HttpApiSchema.status(404)),
  }),
  HttpApiEndpoint.get("download", "/api/reports/:id/file.pdf", {
    params, success: HttpApiSchema.StreamUint8Array({ contentType: "application/pdf" }),
  }),
))

const origin = "https://app.test"
const startApi = () => {
  const release = vi.fn()
  const handlers = HttpApiBuilder.group(reports, "reports", handlers => handlers.handleAll({
    read: ({ params }) => Match.value(params.id).pipe(
      Match.when("missing", () => Effect.fail(new Missing(params))),
      Match.orElse(() => Effect.succeed(params)),
    ),
    download: () => Effect.succeed(HttpServerResponse.stream(
      Stream.make(new TextEncoder().encode("%PDF-1.7\n"), new TextEncoder().encode("%%EOF")).pipe(
        Stream.ensuring(Effect.sync(() => release())),
      ),
      { contentType: "application/pdf", headers: { "content-disposition": "attachment; filename=report.pdf" } },
    )),
  }))
  const api = HttpApiBuilder.layer(reports, { openapiPath: "/api/schema.json" }).pipe(
    Layer.provide(handlers), Layer.provide(HttpServer.layerServices),
  )
  const mounted = mount("/api/", HttpRouter.toWebHandler(api, { disableLogger: true }))
  onTestFinished(mounted.dispose)
  return { ...mounted, release }
}

it("mounts a native API once, leaves documents alone and streams downloads without a query", async () => {
  const { handleRequest, release } = startApi()
  const request = (path: string) => new Request(origin + path)
  expect(handleRequest(request("/apiary"))).toBeUndefined()
  expect(handleRequest(request("/reports/12"))).toBeUndefined()
  expect((await handleRequest(request("/api")))?.status).toBe(404)
  expect((await handleRequest(request("/api/unknown")))?.status).toBe(404)
  const spec = await handleRequest(request("/api/schema.json"))
  expect(await spec?.json()).toHaveProperty(["paths", "/api/reports/{id}"])
  const response = await handleRequest(request("/api/reports/12/file.pdf"))
  expect(response?.headers.get("content-type")).toBe("application/pdf")
  expect(response?.headers.get("content-disposition")).toContain("attachment")
  expect(await response?.text()).toBe("%PDF-1.7\n%%EOF")
  expect(release).toHaveBeenCalledOnce()
})

class ReportQuery extends Query.Service<ReportQuery>()("reports/byId", {
  args: params, success: Report, error: Schema.Union([Missing, Schema.String]), freshness: "http",
}) {}

const browser = (fetch: typeof globalThis.fetch) => ReportQuery.toLayer(Effect.gen(function*() {
  const api = yield* HttpApiClient.make(reports, { baseUrl: origin })
  return (params: typeof Report.Type, ctx: Query.Fetch) =>
    fromHttpApi(ctx, api.reports.read({ params, responseMode: "decoded-and-response" })).pipe(
      Effect.mapError(error => Option.getOrElse(Option.liftPredicate(error, Schema.is(Missing)), () => "transport")),
    )
})).pipe(Layer.provide(Layer.merge(FetchHttpClient.layer, Layer.succeed(FetchHttpClient.Fetch, fetch))))

it.each([
  ["default", "no-cache"],
  ["no-store", "no-store"],
] as const)("uses a generated client with typed failures and respects %s transport policy on invalidation", async (cache, revalidation) => {
  const { handleRequest } = startApi()
  const sent: Array<Request> = []
  const api = browser(async (input, init) => {
    const request = new Request(input, init)
    sent.push(request)
    const response = await handleRequest(request)
    if (!response) throw new Error("Request escaped the API mount")
    response.headers.set("cache-control", "private, max-age=120")
    response.headers.set("age", "100")
    return response
  })
  const args = { id: "42" }
  const bound = Route.query(ReportQuery, args)
  await Effect.runPromise(Effect.gen(function*() {
    const store = yield* Store.Store
    const key = yield* ReportQuery.keyOfEffect(args)
    expect((yield* bound.read()).data).toEqual(args)
    expect(yield* ReportQuery.get(args)).toEqual(args)
    expect(sent).toHaveLength(1)
    expect(sent[0].credentials).toBe("omit")
    expect(sent[0].cache).toBe(cache)
    expect(Option.getOrThrow(store.peek(key)).lifetime.freshFor).toBeLessThanOrEqual(20_000)
    yield* ReportQuery.invalidate(args)
    expect(yield* ReportQuery.get(args)).toEqual(args)
    expect(sent[1].cache).toBe(revalidation)
    expect(yield* Effect.flip(ReportQuery.get({ id: "missing" }))).toMatchObject({ _tag: "Missing", id: "missing" })
  }).pipe(
    Effect.scoped, Effect.provide(api), Effect.provide(layerMemory),
    Effect.provideService(FetchHttpClient.RequestInit, { credentials: "omit", cache }),
  ))
})

it("cancels the actual transport when the read or HttpClient stops, leaving the default cache unset", async () => {
  const signals: Array<AbortSignal> = []
  const send: typeof globalThis.fetch = async (_input, init) => {
    expect(init).not.toHaveProperty("cache")
    signals.push(Option.getOrThrow(Option.fromNullishOr(init?.signal)))
    return new Response(null)
  }
  const run = (read: AbortController, client: AbortController) =>
    Effect.runPromise(withFetchOptions({ signal: read.signal, cache: "default" },
      Effect.flatMap(FetchHttpClient.Fetch, fetch => Effect.promise(() =>
        fetch(origin, { signal: client.signal }))),
    ).pipe(Effect.provideService(FetchHttpClient.Fetch, send)))
  const first = new AbortController()
  const second = new AbortController()
  await run(first, new AbortController())
  await run(new AbortController(), second)
  expect(signals.map(signal => signal.aborted)).toEqual([false, false])
  first.abort()
  expect(signals.map(signal => signal.aborted)).toEqual([true, false])
  second.abort()
  expect(signals[1].aborted).toBe(true)
})

it("reports malformed server lifetimes as transport failures and does not cache the value", async () => {
  const args = { id: "42" }
  const client = browser(async () => Response.json(args, { headers: { "x-router-lifetime": "broken" } }))
  await Effect.runPromise(Effect.gen(function*() {
    const store = yield* Store.Store
    const key = yield* ReportQuery.keyOfEffect(args)
    expect(yield* Effect.flip(ReportQuery.get(args))).toBe("transport")
    expect(Option.isNone(store.peek(key))).toBe(true)
  }).pipe(Effect.provide(client), Effect.provide(layerMemory)))
})

it.each([
  ["plain no-store", { "cache-control": "no-store" }, 2],
  ["non-retainable result", { "x-router-lifetime": "null" }, 2],
  ["expired at an intermediary", { "x-router-lifetime": '{"freshFor":60000,"usableFor":60000}', age: "61" }, 2],
  ["revalidated by the browser, fresh in the Store", { "x-router-lifetime": '{"freshFor":60000,"usableFor":60000}', "cache-control": "private, no-cache" }, 1],
  ["a stricter intermediary", { "x-router-lifetime": '{"freshFor":60000,"usableFor":60000}', "cache-control": "no-store" }, 2],
] as const)("keeps the supplied freshness policy for %s", async (_, headers, count) => {
  const args = { id: "42" }
  const fetch = vi.fn(async () => Response.json(args, { headers }))
  await Effect.runPromise(Effect.gen(function*() {
    expect(yield* ReportQuery.get(args)).toEqual(args)
    expect(yield* ReportQuery.get(args)).toEqual(args)
    expect(fetch).toHaveBeenCalledTimes(count)
  }).pipe(Effect.provide(browser(fetch)), Effect.provide(layerMemory)))
})
