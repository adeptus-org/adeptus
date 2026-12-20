import { Context, Effect, Layer, Option } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { expect, it, vi } from "vitest"
import { createServerEntry, CurrentRequest, ResponseHeaders } from "../../src/server"
import { App, Page } from "../../src/web"
import { targetFor } from "../../src/host/Dispatch"

const home = Page.define({ path: "/", view: (_, ui) => ui.el("main", {}) })
const app = App.define({ pages: [home] })
const request = (path: string, user = "guest") =>
  new Request("https://app.test" + path, { headers: { "x-user": user } })

it("composes routes under a shared prefix and keeps API misses out of SSR", async () => {
  const routes = Layer.merge(
    HttpRouter.add("GET", "/live/a", HttpServerResponse.text("a")),
    HttpRouter.add("GET", "/live/b.json", HttpServerResponse.text("b")),
  )
  const entry = createServerEntry(app, { routes, apiPrefixes: ["/live"] })
  try {
    for (const [path, text] of [
      ["/live/a", "a"],
      ["/live/b.json", "b"],
    ] as const) {
      expect(await (await entry.handleRequest(request(path)))?.text()).toBe(text)
    }
    expect(targetFor(new URL("https://app.test/live/z.html"), "GET", "text/html", {}, entry)).toBe("endpoint")
    expect((await entry.handleRequest(request("/live/z.html")))?.status).toBe(404)
    expect(entry.handleRequest(request("/live-docs"))).toBeUndefined()
    expect(entry.handleRequest(request("/assets/index.js"))).toBeUndefined()
  } finally {
    await entry.dispose()
  }
})

class Pool extends Context.Service<Pool, number>()("routes/Pool") {}
class User extends Context.Service<User, string>()("routes/User") {}

it("shares one pool across concurrent HTTP requests with independent services and headers", async () => {
  const open = vi.fn(() => 1)
  const close = vi.fn()
  const release = vi.fn()
  const appLayer = Layer.effect(
    Pool,
    Effect.acquireRelease(Effect.sync(open), () => Effect.sync(() => close())),
  )
  const services = Layer.effect(
    User,
    Effect.gen(function* () {
      const name = Option.getOrThrow(yield* CurrentRequest).headers.get("x-user") ?? ""
      yield* Effect.addFinalizer(() => Effect.sync(() => release(name)))
      yield* (yield* ResponseHeaders).append("x-name", name)
      return name
    }),
  )
  const routes = HttpRouter.add(
    "GET",
    "/api/me",
    Effect.gen(function* () {
      const user = yield* User
      yield* Effect.yieldNow
      return HttpServerResponse.text(user + (yield* Pool))
    }),
  )
  const entry = createServerEntry(app, { routes, appLayer, requestLayer: () => services })
  try {
    const replies = await Promise.all(
      ["A", "B"].map(async (name) => {
        const res = await entry.handleRequest(request("/api/me", name))
        return [res?.headers.get("x-name"), await res?.text()]
      }),
    )
    expect(replies).toEqual([
      ["A", "A1"],
      ["B", "B1"],
    ])
    expect(open).toHaveBeenCalledOnce()
    expect(release.mock.calls.toSorted()).toEqual([["A"], ["B"]])
    expect(close).not.toHaveBeenCalled()
  } finally {
    await entry.dispose()
  }
  expect(close).toHaveBeenCalledOnce()
})

it("builds the router once and passes each POST body through intact", async () => {
  const start = vi.fn()
  const stop = vi.fn()
  const lifecycle = Layer.effectDiscard(
    Effect.acquireRelease(
      Effect.sync(() => start()),
      () => Effect.sync(() => stop()),
    ),
  )
  const echo = HttpRouter.add(
    "POST",
    "/api/echo",
    Effect.gen(function* () {
      const incoming = yield* HttpServerRequest.HttpServerRequest
      return HttpServerResponse.text(yield* incoming.text)
    }),
  )
  const entry = createServerEntry(app, { routes: Layer.merge(echo, lifecycle) })
  try {
    for (const body of ["first", "second"]) {
      const result = await entry.handleRequest(new Request("https://app.test/api/echo", { method: "POST", body }))
      expect(await result?.text()).toBe(body)
    }
    expect(start).toHaveBeenCalledOnce()
    expect(stop).not.toHaveBeenCalled()
  } finally {
    await entry.dispose()
  }
  expect(stop).toHaveBeenCalledOnce()
})
