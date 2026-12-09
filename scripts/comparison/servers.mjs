// Production assets and streaming HTTP on both sides. The benchmark fixture is
// reachable at one shared upstream URL from both servers and the browser.
import { createServer } from "node:http"
import { once } from "node:events"
import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { resolve, join } from "node:path"
import { pathToFileURL } from "node:url"
import { setTimeout as delay } from "node:timers/promises"
import { build, preview } from "vite"
import { dispatch, requestOf, send } from "effect-router/vite"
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
    const entered = Promise.withResolvers(), gate = Promise.withResolvers()
    const held = { entered, gate, once }
    gates.set(path, held)
    return { entered: entered.promise, release() { if (gates.get(path) === held) gates.delete(path); gate.resolve() } }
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
      const body = kind === "stats" ? { ...wire, last }
        : kind === "trades" && requestedTrade !== undefined ? wire.map(trade => ({ ...trade, trade_id: requestedTrade })) : wire
      res.writeHead(fault ?? 200, { "content-type": "application/json", "cache-control": "public, max-age=5, must-revalidate", ...(cors ? { "access-control-allow-origin": "*" } : {}) })
      res.end(JSON.stringify(fault ? { message: "Service unavailable" } : body))
    } catch {
      res.writeHead(404, { "access-control-allow-origin": "*" }).end()
    }
  })
  const origin = await listen(server)
  return {
    origin, log, faults, hold,
    cors(value) { cors = value },
    price(value) { last = value },
    tradeId(value) { tradeId = value },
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
    await build({ root, define, logLevel: "warn", build: { outDir: client, emptyOutDir: true } })
    await build({
      root, configFile: false, define, logLevel: "warn",
      build: { ssr: join(root, "src/entry.server.ts"), outDir: dist, emptyOutDir: true,
        rolldownOptions: { output: { entryFileNames: "render.mjs" } } },
    })
    const template = await readFile(join(client, "index.html"), "utf8")
    const entry = await import(pathToFileURL(join(dist, "render.mjs")).href)
    host = await preview({
      configFile: false, build: { outDir: client }, logLevel: "warn", preview: { host: loopback, port: 0 },
      plugins: [{
        name: "market-ssr",
        configurePreviewServer(server) {
          server.middlewares.use(async (req, res, next) => {
            const url = new URL(req.url, "http://" + req.headers.host)
            if (!/^\/public-demo(?:\/|$)/.test(url.pathname)) return next()
            try {
              const request = requestOf(req, res, url)
              await send(await dispatch(request, entry, async () => template), res, request.signal)
            } catch (err) {
              if (!res.destroyed) next(err)
            }
          })
        },
      }],
    })
    return { origin: host.resolvedUrls.local[0].replace(/\/$/, ""), close: async () => { await host.close(); await rm(out, { recursive: true, force: true }) } }
  } catch (err) {
    await host?.close()
    await rm(out, { recursive: true, force: true })
    throw err
  }
}

const nextRoot = resolve("examples/next-market")
const nextCli = join(nextRoot, "node_modules/next/dist/bin/next")
const remixRoot = resolve("examples/remix-market")

function child(command, args, cwd, env) {
  const proc = spawn(command, args, { cwd, env, stdio: ["ignore", "inherit", "inherit"] })
  const exit = once(proc, "exit")
  return { proc, exit }
}

function providerEnv(upstream) {
  const env = { ...process.env }
  if (upstream) env.QA_REST_ORIGIN = upstream
  else delete env.QA_REST_ORIGIN
  return env
}

async function productionSite(name, buildProcess, startOnPort) {
  const [code, signal] = await buildProcess.exit
  if (code !== 0) throw new Error(`${name} build failed (${signal ?? code})`)
  const probe = createServer()
  const origin = await listen(probe)
  const port = new URL(origin).port
  await new Promise((done) => probe.close(done))
  const { proc, exit } = startOnPort(port)
  const close = async () => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGTERM")
    await exit
  }
  try {
    for (let i = 0; i < 150; i++) {
      if (proc.exitCode !== null || proc.signalCode !== null) break
      try {
        // Route fallback may be a 404, which is enough to establish readiness.
        await (await fetch(origin + "/robots.txt", { signal: AbortSignal.timeout(2000) })).body?.cancel()
        return { origin, close }
      } catch { await delay(100) }
    }
    throw new Error(`${name} did not become ready`)
  } catch (err) { await close(); throw err }
}

export function nextSite(upstream) {
  const env = { ...providerEnv(upstream), NEXT_TELEMETRY_DISABLED: "1" }
  const next = (args) => child(process.execPath, [nextCli, ...args], nextRoot, env)
  return productionSite("Next.js", next(["build"]), (port) => next(["start", "--hostname", loopback, "--port", port]))
}

export async function remixSite(upstream) {
  const out = await mkdtemp(join(remixRoot, ".qa-market-"))
  const remove = () => rm(out, { recursive: true, force: true })
  const env = { ...providerEnv(upstream), NODE_ENV: "production", QA_REMIX_BUILD_DIR: out }
  try {
    const site = await productionSite("Remix", child("npm", ["run", "build"], remixRoot, env), (port) =>
      child(process.execPath, [join(out, "server.mjs")], remixRoot, { ...env, HOST: loopback, PORT: port }))
    return { origin: site.origin, async close() { try { await site.close() } finally { await remove() } } }
  } catch (error) { await remove(); throw error }
}
