// A stream of an app's events as a mountable `text/event-stream` route.
import { Context, Effect, Layer, Option, Stream } from "effect"
import { HttpRouter } from "effect/http"
import { expect, it } from "vitest"
import { eventRoute, mount } from "../../src/server/http"

const read = async (response: Response, until: (text: string) => boolean) => {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let text = ""
  while (!until(text)) {
    const chunk = await reader.read()
    if (chunk.done) return { text, done: true, reader }
    text += chunk.value
  }
  return { text, done: false, reader }
}

it("sends a stream's events as Server-Sent Events, resuming after the browser's last id", async () => {
  const route = eventRoute(
    "/live/feed",
    ({ lastEventId }) => {
      const after = Number(Option.getOrElse(lastEventId, () => "0"))
      return Stream.make(after + 1, after + 2).pipe(
        Stream.map((n) => ({ id: String(n), data: JSON.stringify({ n, text: "line\nbreak" }) })),
      )
    },
    { retry: "2 seconds" },
  )
  const live = mount("/live", HttpRouter.toWebHandler(route, { disableLogger: true }))
  try {
    const response = await live.handleRequest(
      new Request("https://app.test/live/feed", { headers: { "last-event-id": "41" } }),
    )!
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8")
    expect(response.headers.get("cache-control")).toBe("no-store, no-transform")
    const { text, done } = await read(response, () => false)
    expect(done).toBe(true)
    expect(text).toBe(
      "retry: 2000\n\n" +
        'id: 42\ndata: {"n":42,"text":"line\\nbreak"}\n\n' +
        'id: 43\ndata: {"n":43,"text":"line\\nbreak"}\n\n',
    )
  } finally {
    await live.dispose()
  }
})

it("keeps an idle stream open with comments, names its events, and ends it when the router is disposed", async () => {
  const route = eventRoute(
    "/live/feed",
    () => Stream.concat(Stream.make({ event: "status", data: "online" }), Stream.never),
    { heartbeat: "20 millis" },
  )
  const { handler, dispose } = HttpRouter.toWebHandler(route, { disableLogger: true })
  const response = await handler(new Request("https://app.test/live/feed"))
  const { text, reader } = await read(response, (text) => text.includes(":\n\n"))
  expect(text.startsWith("retry: 1000\n\nevent: status\ndata: online\n\n")).toBe(true)
  await dispose()
  let ended = false
  while (!ended) ended = (await reader.read()).done
  expect(ended).toBe(true)
})

it("ends a stream that fails, so its readers reconnect", async () => {
  const route = eventRoute("/live/feed", () => Stream.concat(Stream.make({ data: "first" }), Stream.fail("broken")))
  const { handler, dispose } = HttpRouter.toWebHandler(route, { disableLogger: true })
  try {
    const { text, done } = await read(await handler(new Request("https://app.test/live/feed")), () => false)
    expect([text, done]).toEqual(["retry: 1000\n\ndata: first\n\n", true])
    expect((await handler(new Request("https://app.test/live/feed", { method: "POST" }))).status).toBe(404)
  } finally {
    await dispose()
  }
})

it("reads the services of the request it is provided", async () => {
  class Greeting extends Context.Service<Greeting, string>()("test/Greeting") {}
  const route = eventRoute("/live/feed", () =>
    Stream.fromEffect(Effect.map(Effect.service(Greeting), (data) => ({ data }))),
  ).pipe(HttpRouter.provideRequest(Layer.succeed(Greeting, "given")))
  const { handler, dispose } = HttpRouter.toWebHandler(route, { disableLogger: true })
  try {
    expect((await read(await handler(new Request("https://app.test/live/feed")), () => false)).text).toContain(
      "data: given",
    )
  } finally {
    await dispose()
  }
})
