import type { IncomingMessage, ServerResponse } from "node:http"
import type { Plugin, ViteDevServer } from "vite"
import { Boolean as Bool, Match, Option } from "effect"
import { send } from "@adeptus/core/vite"
import { BRIDGE_EVENTS, BRIDGE_PATHS } from "../BridgeProtocol"
import { readText, sendJson, serveTab, withJson } from "./BridgeHttp"
import { mcpHandler } from "./BridgeMcp"
import { createBridgeSessions, type BridgeStore, type BridgeStoreOptions } from "./BridgeSessions"
import { createRuns } from "./HeadlessRuns"
import { refusal } from "./LocalAccess"
import { popoutHtml } from "./PopoutHtml"

export { createBridgeStore, type BridgeStore, type BridgeStoreOptions } from "./BridgeSessions"

export interface DevtoolsBridgeOptions extends BridgeStoreOptions {
  /** Private development-only bearer token. Do not expose in client environment variables. */
  readonly headless?: { readonly token: string } | undefined
}

const within = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(prefix + "/")

/** The MCP request as the endpoint sees it. Its Origin was already checked against
 * this server's own, which the endpoint cannot know in advance. */
const mcpRequest = (req: IncomingMessage, url: URL, body: string | undefined) => {
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined && name !== "origin") headers.set(name, Array.isArray(value) ? value.join(", ") : value)
  }
  return new Request(url, { method: req.method ?? "GET", headers, body })
}

/** Ends with the client's connection, so a closed stream stops being written. */
const connection = (res: ServerResponse) => {
  const controller = new AbortController()
  res.once("close", () => {
    if (!res.writableFinished) controller.abort()
  })
  return controller.signal
}

/** Prints where agents connect, after Vite's own URLs. Only local URLs: the bridge
 * refuses requests from other machines. */
const printMcpUrl = (server: ViteDevServer) => {
  const print = server.printUrls.bind(server)
  server.printUrls = () => {
    print()
    for (const local of server.resolvedUrls?.local ?? []) {
      server.config.logger.info(`  ➜  MCP:     ${new URL(BRIDGE_PATHS.mcp, local).href}`)
    }
  }
}

/** Explicitly installed by a dev server. No endpoints are registered by the router itself. */
export const attachDevtoolsBridge = (server: ViteDevServer, options: DevtoolsBridgeOptions = {}): BridgeStore => {
  const sessions = createBridgeSessions(options)
  const prefix = BRIDGE_PATHS.devtools
  const mcp = mcpHandler(sessions, { path: BRIDGE_PATHS.mcp })
  server.httpServer?.once("close", () => void mcp.dispose())
  printMcpUrl(server)
  const runs = Option.fromUndefinedOr(options.headless).pipe(
    Option.filter(({ token }) => token.trim().length > 0),
    Option.map(({ token }) => createRuns(token, options.maxEvents)),
  )
  for (const name of [BRIDGE_EVENTS.event, BRIDGE_EVENTS.snapshot, BRIDGE_EVENTS.console, BRIDGE_EVENTS.reply, BRIDGE_EVENTS.disconnect]) {
    server.ws.on(name, (payload: unknown, client) => sessions.receive(client, name, payload))
  }

  server.middlewares.use(async (req, res, next) => {
    const rawUrl = req.url ?? ""
    const url = new URL(rawUrl, "http://localhost")
    const method = (req.method ?? "GET").toUpperCase()
    const isMcp = url.pathname === BRIDGE_PATHS.mcp
    if (!isMcp && !within(url.pathname, prefix)) return next()
    const refused = refusal(req)
    if (refused !== null) {
      return sendJson(res, 403, { error: `The devtools bridge only answers this machine's own pages and tools (${refused}).` })
    }
    if (isMcp) {
      const body = method === "POST" ? await readText(req) : undefined
      if (body === null) return sendJson(res, 413, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Payload too large" } })
      const signal = connection(res)
      return send(await mcp.handler(mcpRequest(req, url, body)), res, signal)
    }
    const endpoint = `${method} ${url.pathname.slice(prefix.length) || "/"}`
    const unavailable = () => sendJson(res, 404, { error: "Headless capture is disabled" })
    return Match.value(endpoint).pipe(
      Match.when("GET /popout", async () => {
        const transformed = await server.transformIndexHtml(rawUrl, popoutHtml)
        res.statusCode = 200
        res.setHeader("content-type", "text/html; charset=utf-8")
        res.end(transformed)
      }),
      Match.when("GET /tabs", () => sendJson(res, 200, { tabs: sessions.listTabs() })),
      Match.when("POST /runs", () =>
        Option.match(runs, {
          onNone: unavailable,
          onSome: (registry) =>
            Bool.match(registry.authorized(req.headers.authorization), {
              onFalse: () => sendJson(res, 401, { error: "Invalid token" }),
              onTrue: () =>
                withJson(req, res, (body) =>
                  Bool.match(registry.accept(body), {
                    onTrue: () => sendJson(res, 202, { accepted: true }),
                    onFalse: () => sendJson(res, 400, { error: "Invalid run batch" }),
                  }),
                ),
            }),
        }),
      ),
      Match.when("GET /runs", () =>
        Option.match(runs, {
          onNone: unavailable,
          onSome: (registry) => {
            const { status, body } = registry.get(url.searchParams)
            sendJson(res, status, body)
          },
        }),
      ),
      Match.orElse(() =>
        Match.value(sessions.select(url.searchParams.get("tabId") ?? undefined)).pipe(
          Match.when({ error: Match.string }, ({ status, error }) =>
            sendJson(res, status, { error, tabs: sessions.listTabs() }),
          ),
          Match.orElse(({ tab }) => serveTab(req, res, endpoint, url.searchParams, tab)),
        ),
      ),
    )
  })
  return sessions.store
}

export const devtoolsBridge = (options: DevtoolsBridgeOptions = {}): Plugin => ({
  name: "adeptus:devtools-bridge",
  apply: "serve",
  configureServer(server) {
    attachDevtoolsBridge(server, options)
  },
})
