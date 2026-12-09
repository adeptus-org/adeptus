import { fileURLToPath } from "node:url"
import { apiOrigin, trade, wireResponse } from "../test/support/coinbase.ts"

const productionQueries = fileURLToPath(new URL("../src/data.server.ts", import.meta.url))
// Only this prototype's Vite server loads the demo with a local Coinbase transport.
export const marketFixturePlugin = {
  name: "streamed-market-fixture",
  enforce: "pre",
  transform(code, id, options) {
    if (options?.ssr && id === productionQueries) {
      return 'import { fixtureFetch as fetch } from "/streaming/fixture-plugin.mjs"\n' + code
    }
  },
}

export async function fixtureFetch(input, init) {
  init?.signal?.throwIfAborted()
  const url = new URL(input)
  if (url.origin !== apiOrigin) throw new Error("Origen inesperado en la prueba de mercado")
  if (url.pathname === "/products/ETH-USD/trades") return Response.json([trade(202)])
  const result = wireResponse(url)
  const value = url.pathname.endsWith("/trades")
    ? [...result, { ...trade(96), price: "100.75" }]
    : result
  return Response.json(value, { headers: { "cache-control": "public, max-age=300" } })
}
