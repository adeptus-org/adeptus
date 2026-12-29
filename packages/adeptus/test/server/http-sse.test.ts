import { Context, Effect, Layer, Schema, Stream } from "effect"
import { HttpServer } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { expect, it, vi } from "vitest"
import { createServerEntry } from "../../src/server"
import { App, Page } from "../../src/web"

setFlagsFromString("--expose-gc")
// The flag above adds `gc` to every context created after it.
const collect: () => void = runInNewContext("gc")

const app = App.define({ pages: [Page.define({ path: "/", view: (_, ui) => ui.el("main", {}) })] })
const feed = HttpApiEndpoint.get("feed", "/api/feed", {
  success: HttpApiSchema.StreamSse({
    events: Schema.Struct({
      id: Schema.String,
      event: Schema.Literal("Update"),
      data: Schema.fromJsonString(Schema.Struct({ text: Schema.String })),
    }),
    keepAlive: "20 millis",
  }),
})
const status = HttpApiEndpoint.get("status", "/api/status", {
  success: HttpApiSchema.StreamSse({ data: Schema.Number, error: Schema.String }),
})
const api = HttpApi.make("events").add(HttpApiGroup.make("live").add(feed, status))
class Viewer extends Context.Service<Viewer, string>()("events/Viewer") {}
const open = () => {
  const release = vi.fn()
  const stop = vi.fn()
  const handlers = HttpApiBuilder.group(api, "live", (handlers) =>
    handlers.handleAll({
      feed: ({ request }) =>
        Effect.map(Viewer, (viewer) =>
          Stream.make({
            id: "42",
            event: "Update" as const,
            data: { text: viewer + (request.headers["last-event-id"] ?? "initial") },
          }).pipe(Stream.concat(Stream.never), Stream.ensuring(Effect.sync(() => stop()))),
        ),
      status: () => Effect.succeed(Stream.make(1).pipe(Stream.concat(Stream.fail("offline")))),
    }),
  )
  const routes = HttpApiBuilder.layer(api).pipe(Layer.provide(handlers), Layer.provide(HttpServer.layerServices))
  const entry = createServerEntry(app, {
    routes,
    requestLayer: (request) =>
      Layer.effect(
        Viewer,
        Effect.acquireRelease(Effect.succeed(request.headers.get("x-user") ?? "guest"), () =>
          Effect.sync(() => release()),
        ),
      ),
  })
  return { entry, release, stop }
}
for (const end of ["cancel", "abort", "dispose"] as const) {
  it("retains the request until SSE " + end + " and releases both scopes", async () => {
    const { entry, release, stop } = open()
    const controller = new AbortController()
    try {
      const response = await entry.handleRequest(
        new Request("https://app.test/api/feed", {
          signal: controller.signal,
          headers: { "last-event-id": "41", "x-user": "Ada" },
        }),
      )
      expect(response?.headers.get("content-type")).toContain("text/event-stream")
      const reader = response?.body?.pipeThrough(new TextDecoderStream()).getReader()
      if (!reader) throw new Error("Expected an event stream")
      let body = ""
      while (!body.includes(": keepalive") || !body.includes("id: 42")) {
        const next = await reader.read()
        if (next.done) throw new Error("Stream closed before first event and heartbeat")
        body += next.value
      }
      expect(body).toContain("event: Update")
      expect(body).toContain('data: {"text":"Ada41"}')
      expect(release).not.toHaveBeenCalled()
      expect(stop).not.toHaveBeenCalled()
      // The host holds only the body now: what ends it must outlive a collection.
      for (let pass = 0; pass < 3; pass++) {
        collect()
        await new Promise((done) => setTimeout(done, 1))
      }
      if (end === "cancel") await reader.cancel()
      if (end === "abort") controller.abort()
      if (end === "dispose") await entry.dispose()
      await vi.waitFor(() => {
        expect(stop).toHaveBeenCalledOnce()
        expect(release).toHaveBeenCalledOnce()
      })
    } finally {
      await entry.dispose()
    }
  })
}
it("passes through Effect's typed SSE failure event and closes the request", async () => {
  const { entry, release } = open()
  try {
    const res = await entry.handleRequest(new Request("https://app.test/api/status"))
    const body = await res?.text()
    expect(body).toContain("data: 1")
    expect(body).toContain("event: effect/http-api/stream/failure")
    expect(body).toContain("offline")
    expect(release).toHaveBeenCalledOnce()
  } finally {
    await entry.dispose()
  }
})
