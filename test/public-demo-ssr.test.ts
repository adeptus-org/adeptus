import { Schema } from "effect"
import { parseHTML } from "./support/html"
import { afterEach, describe, expect, it, vi } from "vitest"
import template from "../public-demo/index.html?raw"
import { render } from "../src/public-demo/entry.server"
import { LateEntry, ServerPayload } from "../src/router/server"
import { apiOrigin, trade, wireResponse } from "./support/coinbase"

const origin = "https://demo.test"
const detail = "/public-demo/item/BTC-USD"
const trades = "/products/BTC-USD/trades"
const responseFor = (url: URL) => Response.json(wireResponse(url), { headers: { "Cache-Control": "public, max-age=30" } })
const request = (path: string, signal?: AbortSignal) => render(new Request(origin + path, { signal }), template)
const payload = (html: string) => Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(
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

describe("el segundo demo en su entrada SSR", () => {
  it("dibuja el filtro en la URL a partir de una sola lectura del catálogo", async () => {
    const upstream = provider()
    const response = await request("/public-demo/?q=eth")
    const html = await response.text()
    expect(response.status).toBe(200)
    expect(payload(html)).toMatchObject({ rendered: true, screen: "Ready", href: "/public-demo/?q=eth" })
    const { document } = parseHTML(html)
    const rows = document.querySelectorAll("[data-testid=catalog] .pair")
    expect(Array.from(rows, (node) => node.getAttribute("href"))).toEqual(["/public-demo/item/ETH-USD"])
    expect(document.querySelector("script[src='/src/public-demo/entry.client.ts']")).toBeTruthy()
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it.each(["success", "empty", "failure"] as const)("entrega el detalle antes de las operaciones (%s)", async (outcome) => {
    const delayed = Promise.withResolvers<Response>()
    const upstream = provider((url) => url.pathname === trades ? delayed.promise : responseFor(url))
    const response = await request(detail)
    const reader = response.body!.getReader()
    const decode = new TextDecoder()
    try {
      const first = decode.decode((await reader.read()).value)
      const state = payload(first)
      expect(response.status).toBe(200)
      expect(parseHTML(first).document.querySelector("[data-testid=trades]")?.getAttribute("data-state")).toBe("Loading")
      const form = parseHTML(first).document.querySelector("form.refresh")
      expect(form?.getAttribute("method")).toBe("post")
      expect(form?.getAttribute("action")).toBe(detail)
      expect(first).not.toContain("<template data-router-patch")
      expect(state).toMatchObject({
        screen: "Ready", rendered: true, href: detail,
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
      if (outcome === "success") expect(patch?.content.querySelector("tr[data-trade-id='48'] td")).toBeTruthy()
      if (outcome === "empty") expect(patch?.content.querySelector("p")?.textContent).toMatch(/no registra operaciones/)
      if (outcome === "failure") expect(patch?.content.querySelector("[role=alert]")?.textContent).toContain("429")
      const script = tailDom.querySelector("script[data-router-late]")
      const late = Schema.decodeUnknownSync(Schema.fromJsonString(LateEntry))(script?.textContent)
      expect(late).toMatchObject({ render: state.render, identity: state.identity, entry: {
        key: state.pending[0].key,
        query: "public/MarketTrades",
        result: outcome !== "failure" ? { _tag: "Success", value: values }
          : { _tag: "Failure", error: { _tag: "MarketError", kind: "http", status: 429 } },
      } })
      expect(tail).toContain("</html>")
      expect(upstream).toHaveBeenCalledTimes(3)
    } finally {
      delayed.resolve(new Response(null, { status: 503 }))
      await reader.cancel()
    }
  })

  it.each([
    ["/public-demo/item/not-a-market", 400, "Invalid", "Mercado no disponible"],
    ["/public-demo/unknown", 404, "NotFound", "Página no encontrada"],
    ["/public-demo/live/BTC-USD", 200, "Loading", "Cargando datos del mercado"],
  ])("resuelve %s antes de consultar al proveedor", async (path, status, screen, message) => {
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

  it("redirige el catálogo sin barra final conservando la búsqueda", async () => {
    const upstream = provider()
    const response = await request("/public-demo?q=eth&ref=test")
    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe(origin + "/public-demo/?q=eth&ref=test")
    expect(upstream).not.toHaveBeenCalled()
  })

  it.each([[404, 404], [429, 429], [500, 502]])(
    "traduce el HTTP %i de Coinbase a %i y transporta el error tipado", async (upstreamStatus, httpStatus) => {
      const upstream = provider(() => new Response(null, { status: upstreamStatus }))
      const response = await request("/public-demo/item/MISSING-USD")
      const html = await response.text()
      expect(response.status).toBe(httpStatus)
      expect(payload(html)).toMatchObject({
        screen: "Failed", rendered: true,
        entries: [{ result: { _tag: "Failure", error: { _tag: "MarketError", kind: "http", status: upstreamStatus } } }],
      })
      expect(parseHTML(html).document.querySelector("[data-testid=route-error]")?.textContent).toContain(String(upstreamStatus))
      expect(upstream).toHaveBeenCalledTimes(1)
    },
  )

  it("aborta el fetch de operaciones pendiente cuando se desconecta el cliente", async () => {
    const entered = Promise.withResolvers<void>()
    const ended = Promise.withResolvers<void>()
    provider((url, signal) => {
      if (url.pathname !== trades) return responseFor(url)
      return new Promise<Response>((_, reject) => {
        signal!.addEventListener("abort", () => {
          ended.resolve()
          reject(signal!.reason)
        }, { once: true })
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
