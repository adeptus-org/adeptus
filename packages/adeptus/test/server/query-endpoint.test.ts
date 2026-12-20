import { Deferred, Effect, Fiber, Layer, Match, Option, Schema } from "effect"
import { TestClock } from "effect/testing"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { afterEach, describe, expect, expectTypeOf, it, onTestFinished, vi } from "@effect/vitest"
import { Journal, Query, Route, Router } from "../../src"
import { queryTiming, timedLoad } from "../../src/core/query/Timing"
import { headless } from "../support/headless"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { CurrentRequest } from "../../src/server"
import { queryRoute } from "../../src/server/http"
import { lifetimeOf } from "../support/lifetime"
import { layerMemory } from "../support/defaults"

const statsTag = Query.tag("stats", { id: Schema.Number })

class Detail extends Query.Service<Detail>()("transport/detail", {
  args: { id: Schema.NumberFromString.check(Schema.isInt()) },
  success: Schema.String,
  error: Schema.String.annotate({ httpApiStatus: 403 }),
  staleTime: "1 minute",
  tags: ({ id }) => [statsTag({ id })],
}) {}
const remote = Query.endpoint(Detail, { path: "/data/detail", onTransportError: () => "transport unavailable" })
const serveDetail = (impl: Layer.Layer<Detail>) => {
  const routes = Layer.merge(queryRoute(remote), HttpRouter.add("GET", "/health", HttpServerResponse.text("ready")))
  const app = HttpRouter.toWebHandler(routes.pipe(HttpRouter.provideRequest(impl)), { disableLogger: true })
  onTestFinished(app.dispose)
  return app.handler
}
const request = (id: string, init?: RequestInit) =>
  new Request("https://app.test/data/detail?" + new URLSearchParams({ args: JSON.stringify({ id }) }), init)

afterEach(() => vi.unstubAllGlobals())

describe("query endpoints", () => {
  it("names a Query.define endpoint given to the browser transport instead of failing to hydrate", () => {
    const Plain = Query.define("transport/plain", {
      success: Schema.String,
      error: Schema.String,
      fetch: () => Effect.succeed("plain"),
    })
    const plain = Query.endpoint(Plain, { path: "/data/plain", onTransportError: () => "offline" })
    // The generated browser entry is untyped JavaScript: it can pass any exported endpoint.
    expect(() => Reflect.apply(Query.client, undefined, [[plain]])).toThrow(
      expect.objectContaining({ _tag: "InvalidDeclaration", reason: "not-a-service", subject: "transport/plain" }),
    )
  })

  it("runs a route's authorize before the read and refuses with 403", async () => {
    const fetched = vi.fn(() => Effect.succeed("secret"))
    const routes = queryRoute(remote, {
      authorize: (request) => (request.headers.has("authorization") ? Effect.void : Effect.fail("anonymous")),
    })
    const app = HttpRouter.toWebHandler(routes.pipe(HttpRouter.provideRequest(Detail.toLayer(fetched))), {
      disableLogger: true,
    })
    onTestFinished(app.dispose)
    expect((await app.handler(request("7"))).status).toBe(403)
    expect(fetched).not.toHaveBeenCalled()
    expect(await (await app.handler(request("7", { headers: { authorization: "Bearer x" } }))).json()).toBe("secret")
  })

  it.effect("reports only the producing loader's Fetch response, including an HTTP failure", () => {
    const serve = serveDetail(
      Detail.toLayer(({ id }) =>
        Match.value(id).pipe(
          Match.when(1, () => Effect.succeed("ok")),
          Match.orElse(() => Effect.fail("refused")),
        ),
      ),
    )
    const send = vi.fn(async (input: string, init: RequestInit) => {
      const request = new Request(new URL(input, "https://app.test"), init)
      const response = await serve(request)
      if (request.headers.get("x-adeptus-query-timing") === "1")
        response.headers.set(
          "x-adeptus-query-timing",
          JSON.stringify({ totalMs: 9, phases: [{ phase: "handler", startMs: 2, durationMs: 4 }] }),
        )
      return response
    })
    vi.stubGlobal("fetch", send)
    const detail = Route.define({
      id: "detail",
      params: Schema.Struct({ id: Schema.NumberFromString }),
      query: ({ params }) => Route.query(Detail, { id: params.id }),
    })
    const local = Route.define({ id: "local", load: () => Effect.succeed("local") })
    const routes = Route.tree([
      { path: "/detail/:id", route: detail },
      { path: "/local", route: local },
    ])
    return Effect.gen(function* () {
      const journal = yield* Journal.make()
      const router = yield* Router.make({ routes }).pipe(
        Effect.provideService(Journal.RouterJournal, { ...journal, queryTimings: true }),
      )
      yield* router.firstScreen
      yield* router.navigate("/local")
      yield* router.navigate("/detail/1")
      expect((yield* Effect.flip(router.navigate("/detail/2")))._tag).toBe("LoadFailed")
      const events = yield* journal.events
      const loads = events.filter((e) => e._tag === "LoaderEnded")
      const samples = events.filter((e) => e._tag === "RouterPhaseRecorded" && e.origin === "server")
      expect(samples).toHaveLength(4)
      for (const [index, load] of [loads[0], loads[2]].entries()) {
        expect(load?.operationId).toBeDefined()
        expect(samples.slice(index * 2, index * 2 + 2)).toMatchObject([
          { operationId: load?.operationId, label: "/data/detail handler", millis: 4 },
          { operationId: load?.operationId, label: "/data/detail total", millis: 9 },
        ])
      }
      expect(loads.map((e) => [e.route, e.fetchStatus])).toEqual([
        ["detail", 200],
        ["local", undefined],
        ["detail", 403],
      ])
      expect(events.some((e) => e._tag === "CacheHit" && e.route === "detail")).toBe(true)
      expect(send).toHaveBeenCalledTimes(2)
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          headless,
          layerMemory,
          Navigation.layerMemory("https://app.test/detail/1"),
          Detail.toLayer(remote.fetch),
        ),
      ),
    )
  })

  it("keeps only the application's services in the HTTP request requirements", () => {
    const route = queryRoute(remote)
    expectTypeOf<Layer.Services<typeof route>>().toEqualTypeOf<
      HttpRouter.HttpRouter | HttpRouter.Request<"Requires", Detail>
    >()
    const provided = route.pipe(HttpRouter.provideRequest(Detail.toLayer(() => Effect.succeed("ok"))))
    expectTypeOf<Layer.Services<typeof provided>>().toEqualTypeOf<HttpRouter.HttpRouter>()
  })

  it("decodes args, reads the request's services and validates the encoded representation independently for each session", async () => {
    const impl = Detail.toLayer(({ id }) =>
      Effect.gen(function* () {
        const req = Option.getOrThrow(yield* CurrentRequest)
        const user = req.headers.get("cookie")
        return yield* Option.match(Option.fromNullOr(user), {
          onNone: () => Effect.fail("sign in"),
          onSome: (name) => Effect.succeed(name + "/" + id),
        })
      }),
    )
    const serve = serveDetail(impl)
    expect(await (await serve(new Request("https://app.test/health"))).text()).toBe("ready")
    const a = await serve(request("7", { headers: { cookie: "alice" } }))
    expect(await a.json()).toBe("alice/7")
    expect(a.headers.get("vary")).toBe("Cookie, Authorization")
    expect(a.headers.get("cache-control")).toBe("private, no-cache")
    const etag = Option.getOrThrow(Option.fromNullOr(a.headers.get("etag")))
    expect(etag).toMatch(/^"[a-f0-9]{64}"$/)
    const same = await serve(request("7", { headers: { cookie: "alice", "if-none-match": '"other", W/' + etag } }))
    expect(same.status).toBe(304)
    expect(await same.text()).toBe("")
    expect(same.headers.get("etag")).toBe(etag)
    expect(same.headers.get("x-router-lifetime")).toBeTruthy()
    const head = await serve(request("7", { method: "HEAD", headers: { cookie: "alice" } }))
    expect(head.status).toBe(200)
    expect(head.headers.get("etag")).toBe(etag)
    expect(head.body).toBeNull()
    const b = await serve(request("7", { headers: { cookie: "bob", "if-none-match": etag } }))
    expect(b.status).toBe(200)
    expect(await b.json()).toBe("bob/7")
    const refused = await serve(request("7"))
    expect(refused.status).toBe(403)
    expect(await refused.json()).toBe("sign in")
    expect(refused.headers.get("cache-control")).toContain("no-store")
    expect((await serve(request("wrong"))).status).toBe(400)
    expect((await serve(new Request("https://app.test/data/detail"))).status).toBe(400)
    expect((await serve(new Request(request("7").url + "&args=1"))).status).toBe(400)
    const post = await serve(request("7", { method: "POST" }))
    expect(post.status).toBe(405)
    expect(post.headers.get("allow")).toBe("GET, HEAD")
    expect((await serve(new Request("https://app.test/unexposed"))).status).toBe(404)
  })

  it.effect(
    "uses the existing client Store, intersects composite freshness, and honors invalidation and no-store",
    () => {
      let reads = 0
      let cache = "private, max-age=12"
      const stats = Query.define("transport/privateStats", {
        success: Schema.String,
        fetch: (_, ctx) =>
          Effect.sync(() => {
            ctx.respond(new Headers({ "cache-control": cache, age: "9" }))
            return String(++reads)
          }),
      })
      const impl = Detail.toLayer(() => stats.get({}).pipe(Effect.catchTag("InvalidQueryArgs", Effect.die)))
      const serve = serveDetail(impl)
      let last: Response | undefined
      vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
        const req = new Request(new URL(input, "https://app.test"), init)
        last = await serve(req)
        return last
      })
      return Effect.gen(function* () {
        const store = yield* Store.Store
        const args = { id: 7 }
        const key = yield* Detail.keyOfEffect(args)
        expect(yield* Detail.get(args)).toBe("1")
        expect(yield* Detail.get(args)).toBe("1")
        const lifetime = Option.getOrThrow(yield* lifetimeOf(store, key))
        expect(lifetime.freshFor).toBeGreaterThan(0)
        expect(lifetime.freshFor).toBeLessThanOrEqual(3000)
        cache = "private, no-store"
        yield* store.expire([statsTag({ id: 7 })])
        expect(yield* Detail.get(args)).toBe("2")
        expect(last?.headers.get("cache-control")).toContain("no-store")
        expect(last?.headers.has("etag")).toBe(false)
        expect(Option.isNone(store.peek(key))).toBe(true)
        expect(yield* Detail.get(args)).toBe("3")
      }).pipe(Effect.provide(Detail.toLayer(remote.fetch)), Effect.provide(layerMemory))
    },
  )

  it.effect("charges transport time and Age once even if the wall clock moves backwards", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(5000)
      const sent = Promise.withResolvers<void>()
      const response = Promise.withResolvers<Response>()
      vi.stubGlobal("fetch", () => {
        sent.resolve()
        return response.promise
      })
      const store = yield* Store.Store
      const args = { id: 7 }
      const key = yield* Detail.keyOfEffect(args)
      const request = yield* Effect.forkChild(Detail.get(args))
      yield* Effect.promise(() => sent.promise)
      yield* TestClock.adjust(250)
      yield* TestClock.setTime(0)
      response.resolve(
        Response.json("ok", {
          headers: { "x-router-lifetime": '{"freshFor":3000,"usableFor":4000}', age: "1" },
        }),
      )
      expect(yield* Fiber.join(request)).toBe("ok")
      expect(Option.getOrThrow(yield* lifetimeOf(store, key))).toEqual({ freshFor: 1750, usableFor: 2750 })
    }).pipe(Effect.provide(Detail.toLayer(remote.fetch)), Effect.provide(layerMemory)),
  )

  it.effect("keeps the server's no-store bound through a wrapped respond and a parent query", () => {
    const send = vi.fn(async () => Response.json("private", { headers: { "x-router-lifetime": "null" } }))
    vi.stubGlobal("fetch", send)
    const wrapped = Detail.toLayer((args, ctx) =>
      remote.fetch(args, { ...ctx, respond: (response) => ctx.respond(response) }),
    )
    const summary = Query.define("transport/summary", {
      args: { id: Schema.Number },
      success: Schema.String,
      error: Schema.String,
      staleTime: "1 hour",
      fetch: (args) => Detail.get(args).pipe(Effect.catchTag("InvalidQueryArgs", Effect.die)),
    })
    return Effect.gen(function* () {
      const store = yield* Store.Store
      const args = { id: 7 }
      expect(yield* summary.get(args)).toBe("private")
      expect(Option.isNone(store.peek(yield* Detail.keyOfEffect(args)))).toBe(true)
      expect(Option.isNone(store.peek(yield* summary.keyOfEffect(args)))).toBe(true)
      expect(yield* summary.get(args)).toBe("private")
      expect(send).toHaveBeenCalledTimes(2)
    }).pipe(Effect.provide(wrapped), Effect.provide(layerMemory))
  })

  it.effect("isolates late remote restrictions from a newer attempt for the same key", () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json("fresh", { headers: { "x-router-lifetime": '{"freshFor":30000,"usableFor":30000}' } }),
        )
        .mockResolvedValueOnce(Response.json("private", { headers: { "x-router-lifetime": "null" } })),
    )
    return Effect.gen(function* () {
      const args = { id: 7 }
      const timed = timedLoad(yield* Detail.keyOfEffect(args), queryTiming(Detail.definition))
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const request = (respond: Query.Fetch["respond"]) =>
        remote.fetch(args, {
          signal: new AbortController().signal,
          cache: "default",
          respond: (response) => respond(response),
        })
      const first = yield* Effect.forkChild(
        timed.attempt((respond) =>
          Deferred.succeed(entered, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.andThen(request(respond)),
          ),
        ),
      )
      yield* Deferred.await(entered)
      expect(yield* timed.attempt(request)).toBe("fresh")
      const policy = Option.getOrThrow(timed.freshness())
      expect(policy.keep).toBe(true)
      expect(policy.freshFor).toBeGreaterThan(0)
      expect(policy.freshFor).toBeLessThanOrEqual(30000)
      yield* Deferred.succeed(release, undefined)
      expect(yield* Fiber.join(first)).toBe("private")
      expect(Option.getOrThrow(timed.freshness())).toEqual(policy)
    })
  })

  it.effect("accepts a plain HTTP callback when fetching directly without a Store", () =>
    Effect.gen(function* () {
      expectTypeOf<Query.Fetch["respond"]>().toEqualTypeOf<(response: Response | Headers) => void>()
      vi.stubGlobal("fetch", async () => Response.json("one shot", { headers: { "x-router-lifetime": "null" } }))
      const direct = remote.fetch(
        { id: 7 },
        { signal: new AbortController().signal, cache: "default", respond: vi.fn() },
      )
      expect(yield* direct).toBe("one shot")
    }),
  )

  it("isolates concurrent readers of the same key even when one disconnects", async () => {
    const started = Effect.runSync(Deferred.make<void>())
    const serve = serveDetail(
      Detail.toLayer(() =>
        Effect.gen(function* () {
          const current = Option.getOrThrow(yield* CurrentRequest)
          return yield* Match.value(current.headers.get("cookie")).pipe(
            Match.when("alice", () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never)),
            Match.orElse((user) => Effect.succeed(user ?? "anonymous")),
          )
        }),
      ),
    )
    const controller = new AbortController()
    const alice = serve(request("7", { signal: controller.signal, headers: { cookie: "alice" } }))
    await Effect.runPromise(Deferred.await(started))
    try {
      const bob = await serve(request("7", { headers: { cookie: "bob" } }))
      expect(await bob.json()).toBe("bob")
    } finally {
      controller.abort()
    }
    expect((await alice).status).toBe(499)
  })

  it("skips a request that was already aborted", async () => {
    const read = vi.fn(() => Effect.succeed("ok"))
    const serve = serveDetail(Detail.toLayer(read))
    const response = await serve(request("7", { signal: AbortSignal.abort() }))
    expect(response.status).toBe(499)
    expect(read).not.toHaveBeenCalled()
  })

  it("keeps a typed failure and interrupts request-owned work when the connection closes", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json("denied", { status: 403 })))
    await expect(
      Effect.runPromise(
        Effect.flip(Detail.get({ id: 2 })).pipe(
          Effect.provide(Detail.toLayer(remote.fetch)),
          Effect.provide(layerMemory),
        ),
      ),
    ).resolves.toBe("denied")
    const started = Effect.runSync(Deferred.make<void>())
    let released = false
    const pending = Detail.toLayer(() =>
      Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            released = true
          }),
        ),
      ),
    )
    const controller = new AbortController()
    const run = serveDetail(pending)(request("7", { signal: controller.signal }))
    await Effect.runPromise(Deferred.await(started))
    controller.abort()
    expect((await run).status).toBe(499)
    expect(released).toBe(true)
  })

  it("accepts only static same-origin paths and refuses a Redacted codec", () => {
    for (const path of ["//other.test/data", "/data/:id", "/data/*"] as const) {
      expect(() => Query.endpoint(Detail, { path, onTransportError: () => "failed" })).toThrow()
    }
    class Token extends Query.Service<Token>()("private/token", {
      success: Schema.Redacted(Schema.String),
      error: Schema.String,
    }) {}
    expect(() => Query.endpoint(Token, { path: "/data/token", onTransportError: () => "failed" })).toThrow("Redacted")
  })

  it.effect("a query that declares Query.TransportError is an endpoint with only its path", () =>
    Effect.gen(function* () {
      class Title extends Query.Service<Title>()("transport/title", {
        success: Schema.String,
        error: Query.TransportError,
      }) {}
      const titled = Query.endpoint(Title, { path: "/data/title" })
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
      )
      const error = yield* Effect.flip(
        titled.fetch({}, { signal: new AbortController().signal, cache: "default", respond: () => undefined }),
      )
      expect(error).toBeInstanceOf(Query.TransportError)
      expect(error).toMatchObject({ _tag: "QueryTransportError", path: "/data/title" })
      expectTypeOf(error).toEqualTypeOf<Query.TransportError>()
      class Plain extends Query.Service<Plain>()("transport/plain", { success: Schema.String }) {}
      // @ts-expect-error a query whose error cannot hold a transport failure says how one becomes its error
      void Query.endpoint(Plain, { path: "/data/plain" })
    }),
  )
})
