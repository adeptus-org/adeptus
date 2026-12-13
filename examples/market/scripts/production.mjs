import { cp, mkdir, mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createBuilder, preview } from "vite"
import { stats, trade } from "../test/support/coinbase.ts"
import { startProvider } from "./fixtures.mjs"

const market = fileURLToPath(new URL("../", import.meta.url))
const product = "/products/BTC-USD"

// Hold just the next request. A refresh may finish before the original SSR stream.
function controlledMarket(provider) {
  let pending
  const state = { price: stats.last, tradeId: 97, failTrades: false }
  const requests = provider.fixtures(async url => {
    if (url.pathname === product + "/stats") return { json: { ...stats, last: state.price } }
    if (url.pathname !== product + "/trades") return
    if (state.failTrades) return { status: 503, json: { message: "Service unavailable" } }
    const result = { json: [trade(state.tradeId)] }
    if (pending) {
      const held = pending
      pending = undefined
      held.entered.resolve()
      await held.gate.promise
    }
    return result
  })
  return {
    origin: provider.origin, state, requests,
    holdTrades() {
      const held = { entered: Promise.withResolvers(), gate: Promise.withResolvers() }
      pending = held
      return {
        entered: held.entered.promise,
        release() {
          if (held === pending) pending = undefined
          held.gate.resolve()
        },
      }
    },
  }
}

// Build the real app with its own Vite config, leaving any existing dist/ intact.
export async function startProduction() {
  const scratch = join(market, ".vp")
  await mkdir(scratch, { recursive: true })
  const root = await mkdtemp(join(scratch, "production-"))
  let provider, host
  async function close() {
    try {
      await host?.close()
    } finally {
      try { await provider?.close() } finally { await rm(root, { recursive: true, force: true }) }
    }
  }
  try {
    provider = await startProvider()
    const upstream = controlledMarket(provider)
    for (const name of ["src", "index.html", "vite.config.ts"]) {
      await cp(join(market, name), join(root, name), { recursive: true })
    }
    const builder = await createBuilder({
      root, logLevel: "warn",
      define: { "import.meta.env.VITE_MARKET_REST_ORIGIN": JSON.stringify(provider.origin) },
    })
    await builder.buildApp()
    host = await preview({ root, logLevel: "warn", preview: { host: "127.0.0.1", port: 0 } })
    return { origin: new URL(host.resolvedUrls.local[0]).origin, upstream, close }
  } catch (error) {
    await close()
    throw error
  }
}
