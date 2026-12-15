import { Schema } from "effect"
import { parseHTML } from "./support/html"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import template from "../index.html?raw"
import { render } from "../src/entry.server"
import { LateEntry, ServerPayload } from "@adeptus/core/internal"
import { apiOrigin, trade, wireResponse } from "./support/coinbase"

const origin = "https://demo.test"
const detail = "/public-demo/item/BTC-USD"
const trades = "/products/BTC-USD/trades"
const responseFor = (url: URL) =>
  Response.json(wireResponse(url), { headers: { "Cache-Control": "public, max-age=30" } })
const request = (path: string, signal?: AbortSignal) => render(new Request(origin + path, { signal }), template)
const payload = (html: string) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(
    parseHTML(html).document.querySelector("#router-state")?.textContent,
  )

function provider(reply: (url: URL, signal: AbortSignal | null) => Response | Promise<Response> = responseFor) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    expect(url.origin).toBe(apiOrigin)
    return reply(url, init?.signal ?? null)
  })
  vi.stubGlobal("fetch", fetch)
  return fetch
}

afterEach(() => vi.unstubAllGlobals())

describe("Market SSR", () => {
  it("renders the URL filter with a single catalog read", async () => {
    const upstream = provider()
    const response = await request("/public-demo/?q=eth")
    const html = await response.text()
    expect(response.status).toBe(200)
    expect(payload(html)).toMatchObject({ rendered: true, screen: "Ready", href: "/public-demo/?q=eth" })
    const { document } = parseHTML(html)
    expect(document.documentElement.lang).toBe("en")
    expect(document.querySelector("h1")?.textContent).toBe("USD markets")
    const rows = document.querySelectorAll("[data-testid=catalog] .pair")
    expect(Array.from(rows, (node) => node.getAttribute("href"))).toEqual(["/public-demo/item/ETH-USD"])
    expect(document.querySelector("script[src='/src/entry.client.ts']")).toBeTruthy()
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it.each(["success", "empty", "failure"] as const)(
    "streams the market summary before the trades (%s)",
    async (outcome) => {
      const delayed = Promise.withResolvers<Response>()
      const upstream = provider((url) => (url.pathname === trades ? delayed.promise : responseFor(url)))
      const response = await request(detail)
      const reader = response.body!.getReader()
      const decode = new TextDecoder()
      try {
        const first = decode.decode((await reader.read()).value)
        const state = payload(first)
        expect(response.status).toBe(200)
        expect(parseHTML(first).document.querySelector("[data-testid=trades]")?.getAttribute("data-state")).toBe(
          "Loading",
        )
        const form = parseHTML(first).document.querySelector("form.refresh")
        expect(form?.getAttribute("method")).toBe("post")
        expect(form?.getAttribute("action")).toBe(detail)
        expect(first).not.toContain("<template data-router-patch")
        expect(state).toMatchObject({
          screen: "Ready",
          rendered: true,
          href: detail,
          entries: [{ query: "public/MarketDetail", result: { _tag: "Success" } }],
          pending: [{ query: "public/MarketTrades" }],
        })
        const values = outcome === "empty" ? [] : [trade(48)]
        delayed.resolve(outcome === "failure" ? new Response(null, { status: 429 }) : Response.json(values))
        let tail = ""
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          tail += decode.decode(chunk.value, { stream: true })
        }
        tail += decode.decode()
        const tailDom = parseHTML("<html><body>" + tail).document
        const patch = tailDom.querySelector<HTMLTemplateElement>("template[data-router-patch]")
        expect(patch?.getAttribute("data-router-render")).toBe(state.render)
        if (outcome === "success") {
          const cells = patch!.content.querySelectorAll("tr[data-trade-id='48'] td")
          expect(Array.from(cells, (cell) => cell.textContent)).toEqual(["12:34:56", "101.23", "0.1"])
        }
        if (outcome === "empty") expect(patch?.content.querySelector("p")?.textContent).toMatch(/No trades yet/)
        if (outcome === "failure") expect(patch?.content.querySelector("[role=alert]")?.textContent).toContain("429")
        const script = tailDom.querySelector("script[data-router-late]")
        const late = Schema.decodeUnknownSync(Schema.fromJsonString(LateEntry))(script?.textContent)
        expect(late).toMatchObject({
          render: state.render,
          identity: state.identity,
          entry: {
            key: state.pending[0].key,
            query: "public/MarketTrades",
            result:
              outcome !== "failure"
                ? { _tag: "Success", value: values }
                : { _tag: "Failure", error: { _tag: "MarketError", kind: "http", status: 429 } },
          },
        })
        expect(tail).toContain("</html>")
        expect(upstream).toHaveBeenCalledTimes(3)
      } finally {
        delayed.resolve(new Response(null, { status: 503 }))
        await reader.cancel()
      }
    },
  )

  it.each([
    ["/public-demo/item/not-a-market", 400, "Invalid", "Market unavailable"],
    ["/public-demo/unknown", 404, "NotFound", "Page not found"],
    ["/public-demo/live/BTC-USD", 200, "Loading", "Loading market data"],
  ])("handles %s without contacting the provider", async (path, status, screen, message) => {
    const upstream = provider()
    const socket = vi.fn()
    vi.stubGlobal("WebSocket", socket)
    const response = await request(String(path))
    expect(response.status).toBe(status)
    const html = await response.text()
    expect(payload(html)).toMatchObject({ href: path, screen, rendered: true, entries: [], pending: [] })
    expect(parseHTML(html).document.querySelector("#view")?.textContent).toContain(message)
    expect(upstream).not.toHaveBeenCalled()
    expect(socket).not.toHaveBeenCalled()
  })

  it.each(["/", "/public-demo"])("redirects %s to the catalog and preserves the query string", async (path) => {
    const upstream = provider()
    const response = await request(path + "?q=eth&ref=test")
    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe(origin + "/public-demo/?q=eth&ref=test")
    expect(upstream).not.toHaveBeenCalled()
  })

  it.each([
    [404, 404],
    [429, 429],
    [500, 502],
  ])("maps Coinbase HTTP %i to %i and includes the typed error in the payload", async (upstreamStatus, httpStatus) => {
    const upstream = provider(() => new Response(null, { status: upstreamStatus }))
    const response = await request("/public-demo/item/MISSING-USD")
    const html = await response.text()
    expect(response.status).toBe(httpStatus)
    expect(payload(html)).toMatchObject({
      screen: "Failed",
      rendered: true,
      entries: [{ result: { _tag: "Failure", error: { _tag: "MarketError", kind: "http", status: upstreamStatus } } }],
    })
    expect(parseHTML(html).document.querySelector("[data-testid=route-error]")?.textContent).toContain(
      String(upstreamStatus),
    )
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it("aborts the pending trades request when the client disconnects", async () => {
    const entered = Promise.withResolvers<void>()
    const ended = Promise.withResolvers<void>()
    provider((url, signal) => {
      if (url.pathname !== trades) return responseFor(url)
      return new Promise<Response>((_, reject) => {
        signal!.addEventListener(
          "abort",
          () => {
            ended.resolve()
            reject(signal!.reason)
          },
          { once: true },
        )
        entered.resolve()
      })
    })
    const controller = new AbortController()
    const response = await request(detail, controller.signal)
    const reader = response.body!.getReader()
    try {
      expect(payload(new TextDecoder().decode((await reader.read()).value)).pending).toHaveLength(1)
      await entered.promise
      controller.abort()
      await ended.promise
    } finally {
      await reader.cancel().catch(() => {})
    }
  })
})
