import { Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { apiOrigin, trade, wireResponse } from "../test/support/coinbase"

const send: typeof globalThis.fetch = async (input, init) => {
  init?.signal?.throwIfAborted()
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.origin !== apiOrigin) throw new Error("Origen inesperado en la prueba de mercado")
  if (url.pathname === "/products/ETH-USD/trades") return Response.json([trade(202)])
  const result = wireResponse(url)
  const value = url.pathname.endsWith("/trades") && Array.isArray(result)
    ? [...result, { ...trade(96), price: "100.75" }]
    : result
  return Response.json(value, { headers: { "cache-control": "public, max-age=300" } })
}

export const fixture = Layer.succeed(FetchHttpClient.Fetch, send)
