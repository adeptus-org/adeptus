import type { Plugin, ViteDevServer } from "vite"
import { Boolean as Bool, Match, Option } from "effect"
import { BRIDGE_EVENTS } from "../BridgeProtocol"
import { sendJson, serveTab, withJson } from "./BridgeHttp"
import { respondMcp } from "./BridgeMcp"
import { createBridgeSessions, type BridgeStore, type BridgeStoreOptions } from "./BridgeSessions"
import { createRuns } from "./HeadlessRuns"
import { popoutHtml } from "./PopoutHtml"

export { createBridgeStore, type BridgeStore, type BridgeStoreOptions } from "./BridgeSessions"

export interface DevtoolsBridgeOptions extends BridgeStoreOptions {
  readonly basePath?: string | undefined
  /** Private development-only bearer token. Do not expose in client environment variables. */
  readonly headless?: { readonly token: string } | undefined
}

/** Explicitly installed by a dev server. No endpoints are registered by the router itself. */
export const attachDevtoolsBridge = (server: ViteDevServer, options: DevtoolsBridgeOptions = {}): BridgeStore => {
  const sessions = createBridgeSessions(options)
  const prefix = `/${(options.basePath ?? "__effect_router/devtools").replace(/^\/|\/$/g, "")}`
  const runs = Option.fromUndefinedOr(options.headless).pipe(
    Option.filter(({ token }) => token.trim().length > 0),
    Option.map(({ token }) => createRuns(token, options.maxEvents)),
  )
  for (const name of [BRIDGE_EVENTS.event, BRIDGE_EVENTS.snapshot, BRIDGE_EVENTS.disconnect]) {
    server.ws.on(name, (payload: unknown, client) => sessions.receive(client, name, payload))
  }

  server.middlewares.use(async (req, res, next) => {
    const rawUrl = req.url ?? ""
    const url = new URL(rawUrl, "http://localhost")
    const method = (req.method ?? "GET").toUpperCase()
    const mcp = method === "POST" && url.pathname === "/__effect_router/mcp"
    const local = url.pathname === prefix || url.pathname.startsWith(prefix + "/")
    const endpoint = `${method} ${url.pathname.slice(prefix.length) || "/"}`
    const site = req.headers["sec-fetch-site"]
    const unavailable = () => sendJson(res, 404, { error: "Headless capture is disabled" })
    return Match.value(endpoint).pipe(
      Match.when(
        () => !local && !mcp,
        () => next(),
      ),
      Match.when(
        () => site === "cross-site" || site === "same-site",
        () => sendJson(res, 403, { error: "Expected same origin" }),
      ),
      Match.when(
        () => mcp,
        () => withJson(req, res, (body) => sendJson(res, 200, respondMcp(sessions, body))),
      ),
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
  name: "effect-router:devtools-bridge",
  apply: "serve",
  configureServer(server) {
    attachDevtoolsBridge(server, options)
  },
})
