// Transport boundaries that ordinary successful public requests cannot exercise.
import { Effect, Fiber, Layer, Stream } from "effect"
import { FetchHttpClient, type HttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { MarketDetail, MarketFeed, MarketList, MarketTrades } from "../src/data"
import { fetchList, marketReads, MarketById, StatsByMarket } from "../src/data.server"
import { Store } from "@adeptus/core/advanced"
import { marketIds, product, stats, trade } from "./support/coinbase"
import * as Cache from "@adeptus/core/cache"

afterEach(() => vi.unstubAllGlobals())
const id = "BTC-USD"
const inStore = <A, E>(
  program: Effect.Effect<
    A,
    E,
    Store.Store | Store.Ports | MarketDetail | MarketList | MarketTrades | HttpClient.HttpClient
  >,
) =>
  program.pipe(
    Effect.provide(marketReads),
    Effect.provide(FetchHttpClient.layer),
    Effect.provide(Store.layer.pipe(Layer.provideMerge(Store.ports(Cache.memory)))),
  )

describe("Public REST API", () => {
  it.effect("lists featured markets in order and skips missing symbols", () =>
    Effect.gen(function* () {
      vi.stubGlobal("fetch", async () => Response.json(["DOGE-USD", "SOL-USD", id].map(product)))
      expect((yield* inStore(MarketList.get({}))).map((m) => m.id)).toEqual([id, "SOL-USD"])
    }),
  )

  it.effect.each([404, 429, 500])("preserves HTTP %i and skips the stats request after a failure", (status) =>
    Effect.gen(function* () {
      const fetch = vi.fn(async () => new Response(null, { status }))
      vi.stubGlobal("fetch", fetch)
      expect(yield* inStore(Effect.flip(MarketDetail.get({ id })))).toMatchObject({ kind: "http", status })
      expect(fetch).toHaveBeenCalledTimes(1)
    }),
  )

  it.effect.each([
    ["malformed JSON", '{"id":'],
    ["an empty body", ""],
    ["a different symbol", JSON.stringify(product("ETH-USD"))],
    ["a missing field", JSON.stringify({ id })],
  ])("rejects %s with a typed error", ([, body]) =>
    Effect.gen(function* () {
      vi.stubGlobal("fetch", async () => new Response(body))
      expect(yield* inStore(Effect.flip(MarketById.get({ id })))).toMatchObject({ kind: "invalid-data" })
    }),
  )

  it.effect("rejects a nonnumeric price and an invalid timestamp", () =>
    Effect.gen(function* () {
      vi.stubGlobal("fetch", async (url: URL) =>
        Response.json(url.pathname.endsWith("/stats") ? { ...stats, low: "n/a" } : [{ ...trade(3), time: "n/a" }]),
      )
      expect(yield* inStore(Effect.flip(StatsByMarket.get({ id })))).toMatchObject({ kind: "invalid-data" })
      expect(yield* inStore(Effect.flip(MarketTrades.get({ id })))).toMatchObject({ kind: "invalid-data" })
    }),
  )

  it.effect("distinguishes a network outage from a Coinbase response", () =>
    Effect.gen(function* () {
      vi.stubGlobal("fetch", async () => {
        throw new TypeError("offline")
      })
      expect(yield* inStore(Effect.flip(MarketById.get({ id })))).toMatchObject({ kind: "network", status: null })
    }),
  )

  it.effect.each([
    ["default", undefined],
    ["no-cache", "no-cache"],
  ] as const)(
    "applies the %s cache policy to the upstream request and reports the response headers to the router",
    ([cache, expected]) =>
      Effect.gen(function* () {
        const response = Response.json(marketIds.map(product), { headers: { "cache-control": "public, max-age=5" } })
        const fetch = vi.fn<typeof globalThis.fetch>(async () => response)
        vi.stubGlobal("fetch", fetch)
        const respond = vi.fn()
        const options = { signal: new AbortController().signal, cache, respond }
        const list = yield* fetchList({}, options).pipe(Effect.provide(FetchHttpClient.layer))
        expect(list.map((m) => m.id)).toEqual(marketIds)
        expect(fetch).toHaveBeenCalledWith(
          expect.objectContaining({ pathname: "/products" }),
          expect.objectContaining({
            credentials: "omit",
            signal: expect.any(AbortSignal),
            headers: { "user-agent": "Adeptus-Market/0.1" },
          }),
        )
        expect(fetch.mock.calls[0][1]?.cache).toBe(expected)
        expect(respond).toHaveBeenCalledWith(response.headers)
      }),
  )

  it.effect("aborts the request when the query is canceled while reading the response body", () =>
    Effect.gen(function* () {
      const entered = Promise.withResolvers<AbortSignal>()
      vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
        const signal = init.signal!
        return new Response(
          new ReadableStream(
            {
              pull(controller) {
                signal.addEventListener("abort", () => controller.error(signal.reason), { once: true })
                entered.resolve(signal)
              },
            },
            { highWaterMark: 0 },
          ),
        )
      })
      const controller = new AbortController()
      const respond = vi.fn()
      const read = yield* Effect.forkChild(
        Effect.flip(fetchList({}, { signal: controller.signal, cache: "default", respond })).pipe(
          Effect.provide(FetchHttpClient.layer),
        ),
      )
      const transport = yield* Effect.promise(() => entered.promise)
      controller.abort()
      expect(transport.aborted).toBe(true)
      expect(yield* Fiber.join(read)).toMatchObject({ kind: "network" })
      expect(respond).not.toHaveBeenCalled()
    }),
  )

  it.effect("interrupts a pending read when it times out", () =>
    Effect.gen(function* () {
      const started = Promise.withResolvers<AbortSignal>()
      vi.stubGlobal(
        "fetch",
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => {
            const signal = init.signal!
            signal.addEventListener("abort", () => reject(signal.reason), { once: true })
            started.resolve(signal)
          }),
      )
      yield* Effect.gen(function* () {
        const result = yield* Effect.forkScoped(Effect.flip(MarketList.get({})))
        const signal = yield* Effect.promise(() => started.promise)
        yield* TestClock.adjust("12 seconds")
        expect(yield* Fiber.join(result)).toMatchObject({ kind: "timeout" })
        expect(signal.aborted).toBe(true)
      }).pipe(
        Effect.provide(marketReads),
        Effect.provide(Store.layer.pipe(Layer.provideMerge(Store.ports(Cache.memory)))),
      )
    }),
  )
})

class SocketStub {
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  send = vi.fn()
  close = vi.fn()
  frame(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) })
  }
}
function installSocket() {
  const connected = Promise.withResolvers<SocketStub>()
  vi.stubGlobal(
    "WebSocket",
    class extends SocketStub {
      constructor() {
        super()
        connected.resolve(this)
      }
    },
  )
  return connected.promise
}
const frame = (trade_id: number, product_id = id) => ({ ...trade(trade_id), type: "ticker", product_id })

describe("Coinbase ticker", () => {
  it.effect("subscribes to the pair, ignores unrelated messages and closes the socket after two prices", () =>
    Effect.gen(function* () {
      const socket = installSocket()
      const result = yield* Effect.forkChild(MarketFeed(id).pipe(Stream.take(2), Stream.runCollect))
      const ws = yield* Effect.promise(() => socket)
      ws.onopen?.()
      expect(JSON.parse(ws.send.mock.calls[0][0])).toEqual({
        type: "subscribe",
        product_ids: [id],
        channels: ["ticker"],
      })
      ws.frame({ type: "subscriptions", channels: [] })
      ws.frame({ type: "future-control" })
      ws.frame(frame(1, "ETH-USD"))
      ws.frame(frame(2))
      ws.frame(frame(3))
      expect((yield* Fiber.join(result)).map((tick) => tick.trade_id)).toEqual([2, 3])
      expect(ws.close).toHaveBeenCalledTimes(1)
      expect(ws.onmessage).toBeNull()
    }),
  )

  it.effect.each([
    ["invalid JSON", "invalid-data", (ws: SocketStub) => ws.onmessage?.({ data: "bad" })],
    ["an invalid ticker message", "invalid-data", (ws: SocketStub) => ws.frame({ ...frame(4), price: "NaN" })],
    ["a rejected subscription", "disconnected", (ws: SocketStub) => ws.frame({ type: "error", message: "invalid" })],
    ["a remote disconnect", "disconnected", (ws: SocketStub) => ws.onclose?.()],
    ["a transport error", "network", (ws: SocketStub) => ws.onerror?.()],
  ] as const)("propagates %s and closes the socket exactly once", ([, kind, send]) =>
    Effect.gen(function* () {
      const socket = installSocket()
      const result = yield* Effect.forkChild(Effect.flip(Stream.runDrain(MarketFeed(id))))
      const ws = yield* Effect.promise(() => socket)
      send(ws)
      expect(yield* Fiber.join(result)).toMatchObject({ kind })
      expect(ws.close).toHaveBeenCalledTimes(1)
      expect(ws.onclose).toBeNull()
    }),
  )

  it.effect("closes the connection if no prices arrive within 20 seconds of confirmation", () =>
    Effect.gen(function* () {
      const socket = installSocket()
      const result = yield* Effect.forkScoped(Effect.flip(Stream.runDrain(MarketFeed(id))))
      const ws = yield* Effect.promise(() => socket)
      ws.frame({ type: "subscriptions" })
      yield* TestClock.adjust("20 seconds")
      expect(yield* Fiber.join(result)).toMatchObject({ kind: "timeout" })
      expect(ws.close).toHaveBeenCalledOnce()
    }),
  )
})
