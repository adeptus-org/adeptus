// The Market example built for production and served with streaming HTTP, beside a
// fixture of its data provider with fixed delays that the server and the browser
// reach at one upstream URL. The adoption and CSP checks run against them.
import { createServer } from "node:http"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { resolve, join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { build, preview } from "vite"
import { routerPlugin } from "@adeptus/core/vite"
import { wireResponse } from "../../examples/market/test/support/coinbase.ts"

const loopback = "127.0.0.1"
export const latency = { list: 25, market: 35, stats: 55, trades: 180 }
async function listen(server) {
  server.listen(0, loopback)
  await once(server, "listening")
  return `http://${loopback}:${server.address().port}`
}

export async function fixture() {
  const log = []
  const faults = new Map()
  const gates = new Map()
  let last = "101.23"
  let tradeId
  let cors = true
  const hold = (path, { once = false } = {}) => {
    const entered = Promise.withResolvers(),
      gate = Promise.withResolvers()
    const held = { entered, gate, once }
    gates.set(path, held)
    return {
      entered: entered.promise,
      release() {
        if (gates.get(path) === held) gates.delete(path)
        gate.resolve()
      },
    }
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://fixture.local")
    const endpoint = url.pathname === "/products" ? "list" : url.pathname.split("/").pop()
    const kind = Object.hasOwn(latency, endpoint) ? endpoint : "market"
    const fault = faults.get(kind)
    const requestedTrade = tradeId
    log.push({ method: req.method, path: url.pathname, kind })
    const held = gates.get(url.pathname)
    if (held) {
      if (held.once) gates.delete(url.pathname)
      held.entered.resolve()
      await held.gate.promise
    }
    await delay(latency[kind])
    try {
      const wire = wireResponse(url)
      const body =
        kind === "stats"
          ? { ...wire, last }
          : kind === "trades" && requestedTrade !== undefined
            ? wire.map((trade) => ({ ...trade, trade_id: requestedTrade }))
            : wire
      res.writeHead(fault ?? 200, {
        "content-type": "application/json",
        "cache-control": "public, max-age=5, must-revalidate",
        ...(cors ? { "access-control-allow-origin": "*" } : {}),
      })
      res.end(JSON.stringify(fault ? { message: "Service unavailable" } : body))
    } catch {
      res.writeHead(404, { "access-control-allow-origin": "*" }).end()
    }
  })
  const origin = await listen(server)
  return {
    origin,
    log,
    faults,
    hold,
    cors(value) {
      cors = value
    },
    price(value) {
      last = value
    },
    tradeId(value) {
      tradeId = value
    },
    close() {
      server.closeAllConnections()
      return new Promise((done) => server.close(done))
    },
  }
}

export async function effectSite(upstream) {
  const root = resolve("examples/market")
  const out = await mkdtemp(resolve(".qa-market-"))
  let host
  try {
    const define = upstream ? { "import.meta.env.VITE_MARKET_REST_ORIGIN": JSON.stringify(upstream) } : {}
    const client = join(out, "client")
    const dist = join(out, "server")
    await build({
      root,
      configFile: false,
      define,
      logLevel: "warn",
      html: { cspNonce: "__ROUTER_NONCE__" },
      build: { outDir: client, emptyOutDir: true },
    })
    await build({
      root,
      configFile: false,
      define,
      logLevel: "warn",
      build: {
        ssr: join(root, "src/entry.server.ts"),
        outDir: dist,
        emptyOutDir: true,
        rolldownOptions: { output: { entryFileNames: "render.mjs" } },
      },
    })
    host = await preview({
      configFile: false,
      build: { outDir: client },
      logLevel: "warn",
      preview: { host: loopback, port: 0 },
      plugins: [
        routerPlugin({
          apiPrefixes: ["/public-demo/_data"],
          previewTemplate: join(client, "index.html"),
          previewServerEntry: join(dist, "render.mjs"),
        }),
      ],
    })
    return {
      origin: host.resolvedUrls.local[0].replace(/\/$/, ""),
      close: async () => {
        await host.close()
        await rm(out, { recursive: true, force: true })
      },
    }
  } catch (err) {
    await host?.close()
    await rm(out, { recursive: true, force: true })
    throw err
  }
}
