import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { fileURLToPath } from "node:url"
import { build, createServer as createVite } from "vite"
import { requestOf, send } from "@adeptus/core/node"

const route = "/public-demo/item/BTC-USD"
// A fresh run needs a document request even after Market's client router has mounted.
const restart = "/streaming/start"
const effectUiRestart = restart + "?renderer=effect-ui"
const shell = new URL("./shell.html", import.meta.url)
const root = fileURLToPath(new URL("../", import.meta.url))

export async function startMarketServer(port = 0) {
  const [clients] = await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: "error",
    build: {
      write: false,
      lib: {
        entry: {
          client: fileURLToPath(new URL("./client.ts", import.meta.url)),
          "effect-ui-client": fileURLToPath(new URL("./effect-ui-client.ts", import.meta.url)),
        },
        formats: ["es"],
        fileName: (_format, entry) => entry + ".js",
      },
    },
  })
  const modules = new Map(
    clients.output.filter((chunk) => chunk.type === "chunk").map((chunk) => ["/" + chunk.fileName, chunk.code]),
  )
  const vite = await createVite({
    root,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false },
    logLevel: "error",
  })
  const endpoints = await vite.ssrLoadModule("/streaming/router.ts").catch(async (error) => {
    await vite.close()
    throw error
  })
  const runs = new Map()
  const server = createServer(async (incoming, outgoing) => {
    const origin = `http://127.0.0.1:${server.address().port}`
    const url = new URL(incoming.url, origin)
    const path = url.pathname
    const mixed = url.searchParams.get("renderer") === "effect-ui"
    if (incoming.method === "GET" && modules.has(path)) {
      return outgoing
        .writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" })
        .end(modules.get(path))
    }
    if (incoming.method === "GET" && (path === "/" || path === restart)) {
      return outgoing
        .writeHead(302, { location: mixed ? route + "?renderer=effect-ui" : route, "cache-control": "no-store" })
        .end()
    }
    if (incoming.method === "POST" && path.startsWith("/release/")) {
      const run = runs.get(path.slice("/release/".length))
      if (!run) return outgoing.writeHead(404).end()
      run.release()
      return outgoing.writeHead(204, { "cache-control": "no-store", "x-market-reads": String(run.reads) }).end()
    }
    if (path.startsWith("/public-demo/_data/") || (incoming.method === "POST" && path === route)) {
      const request = requestOf(incoming, outgoing, url)
      try {
        const response = (await endpoints.handleRequest(request)) ?? new Response(null, { status: 404 })
        await send(response, outgoing, request.signal)
      } catch (error) {
        if (!request.signal.aborted) {
          console.error(error)
          outgoing.end()
        }
      }
      return
    }
    if (incoming.method !== "GET" || path !== route) {
      return outgoing.writeHead(404).end()
    }

    const id = randomUUID()
    const gate = Promise.withResolvers()
    const run = { reads: 0, release: gate.resolve }
    runs.set(id, run)
    const request = requestOf(incoming, outgoing, url)
    try {
      const template = (await readFile(shell, "utf8"))
        .replaceAll("__RUN_ID__", id)
        .replaceAll("__CLIENT_LABEL__", mixed ? "Effect UI" : "Page.template")
        .replaceAll("__CLIENT_MODULE__", mixed ? "/effect-ui-client.js" : "/client.js")
        .replaceAll("__REPEAT_URL__", mixed ? effectUiRestart : restart)
        .replaceAll("__COMPARE_URL__", mixed ? restart : effectUiRestart)
        .replaceAll("__COMPARE_LABEL__", mixed ? "Compare with Page.template" : "Compare with Effect UI")
      const response = await endpoints.renderMarket(
        request,
        () => {
          if (++run.reads !== 1) throw new Error("The server requested trades twice")
          return gate.promise
        },
        template,
      )
      await send(response, outgoing, request.signal)
    } catch (error) {
      if (!request.signal.aborted) {
        console.error(error)
        if (!outgoing.headersSent) outgoing.writeHead(500, { "content-type": "text/plain; charset=utf-8" })
        outgoing.end("Could not open the market summary.")
      }
    } finally {
      runs.delete(id)
      gate.resolve()
    }
  })
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "127.0.0.1", resolve)
  }).catch(async (error) => {
    await Promise.all([endpoints.dispose(), vite.close()])
    throw error
  })
  return {
    origin: new URL(`http://127.0.0.1:${server.address().port}`),
    async close() {
      const closed = new Promise((resolve) => server.close(resolve))
      server.closeAllConnections()
      await closed
      await Promise.all([endpoints.dispose(), vite.close()])
    },
  }
}

if (import.meta.main) {
  const server = await startMarketServer(Number(process.env.PORT ?? 4187))
  console.log(`Streaming demo at ${server.origin}`)
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => server.close())
}
