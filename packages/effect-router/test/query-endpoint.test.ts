import { Deferred, Effect, Option, Schema } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Query } from "../src"
import { Store } from "../src/advanced"
import { CurrentRequest, queryHandler } from "../src/server"
import { lifetimeOf } from "./support/lifetime"
import { layerMemory } from "./support/defaults"

const statsTag = Query.tag("stats", { id: Schema.Number })

class Detail extends Query.Service<Detail>()("transport/detail", {
  args: { id: Schema.NumberFromString.check(Schema.isInt()) }, success: Schema.String, error: Schema.String,
  staleTime: "1 minute", tags: ({ id }) => [statsTag({ id })],
}) {}
const remote = Query.endpoint(Detail, { path: "/data/detail", onTransportError: () => "transport unavailable" })
const handle = queryHandler(remote, { status: () => 403 })
const request = (id: string, init?: RequestInit) =>
  new Request("https://app.test/data/detail?" + new URLSearchParams({ args: JSON.stringify({ id }) }), init)

afterEach(() => vi.unstubAllGlobals())

describe("query endpoints", () => {
  it("decodes args, reads the request's services and validates the encoded representation independently for each session", async () => {
    const impl = Detail.toLayer(({ id }) => Effect.gen(function*() {
      const req = Option.getOrThrow(yield* CurrentRequest)
      const user = req.headers.get("cookie")
      if (!user) return yield* Effect.fail("sign in")
      return user + "/" + id
    }))
    const serve = (req: Request) => Effect.runPromise(handle(req).pipe(Effect.provide(impl)))
    const a = await serve(request("7", { headers: { cookie: "alice" } }))
    expect(await a.json()).toBe("alice/7")
    const etag = a.headers.get("etag")!
    expect(etag).toMatch(/^"[a-f0-9]{64}"$/)
    const same = await serve(request("7", { headers: { cookie: "alice", "if-none-match": etag } }))
    expect(same.status).toBe(304)
    expect(await same.text()).toBe("")
    const b = await serve(request("7", { headers: { cookie: "bob", "if-none-match": etag } }))
    expect(b.status).toBe(200)
    expect(await b.json()).toBe("bob/7")
    const refused = await serve(request("7"))
    expect(refused.status).toBe(403)
    expect(await refused.json()).toBe("sign in")
    expect(refused.headers.get("cache-control")).toContain("no-store")
    expect((await serve(request("wrong"))).status).toBe(400)
    expect((await serve(request("7", { method: "POST" }))).status).toBe(405)
    expect((await serve(new Request("https://app.test/unexposed"))).status).toBe(404)
  })

  it("uses the existing client Store, intersects composite freshness, and honors invalidation and no-store", async () => {
    let reads = 0
    let cache = "private, max-age=12"
    const stats = Query.define("transport/privateStats", {
      success: Schema.String,
      fetch: (_, ctx) => Effect.sync(() => {
        ctx.respond(new Headers({ "cache-control": cache, age: "9" }))
        return String(++reads)
      }),
    })
    const impl = Detail.toLayer(() => stats.get({}).pipe(Effect.catchTag("InvalidQueryArgs", Effect.die)))
    let last: Response | undefined
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      const req = new Request(new URL(input, "https://app.test"), init)
      last = await Effect.runPromise(handle(req).pipe(Effect.provide(impl)))
      return last
    })
    await Effect.runPromise(Effect.gen(function*() {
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
    }).pipe(Effect.provide(Detail.toLayer(remote.fetch)), Effect.provide(layerMemory)))
  })

  it("keeps a typed failure and interrupts request-owned work when the connection closes", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json("denied", { status: 403 })))
    await expect(Effect.runPromise(Effect.flip(Detail.get({ id: 2 })).pipe(
      Effect.provide(Detail.toLayer(remote.fetch)), Effect.provide(layerMemory),
    ))).resolves.toBe("denied")
    const started = Effect.runSync(Deferred.make<void>())
    let released = false
    const pending = Detail.toLayer(() => Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
      Effect.ensuring(Effect.sync(() => { released = true })),
    ))
    const controller = new AbortController()
    const run = Effect.runPromiseExit(handle(request("7", { signal: controller.signal })).pipe(Effect.provide(pending)))
    await Effect.runPromise(Deferred.await(started))
    controller.abort()
    expect((await run)._tag).toBe("Failure")
    expect(released).toBe(true)
  })

  it("refuses a remote path outside the application and a Redacted codec", () => {
    expect(() => Query.endpoint(Detail, { path: "//other.test/data", onTransportError: () => "failed" })).toThrow()
    class Token extends Query.Service<Token>()("private/token", {
      success: Schema.Redacted(Schema.String), error: Schema.String,
    }) {}
    expect(() => Query.endpoint(Token, { path: "/data/token", onTransportError: () => "failed" })).toThrow("Redacted")
  })
})
