import type { IncomingMessage, ServerResponse } from "node:http"
import type { Plugin, ViteDevServer } from "vite"
import { Effect, Option, Schema } from "effect"
import { HttpServerRequest } from "effect/http"
import { requestOf, send } from "@adeptus/core/node"
import { BRIDGE_EVENTS, BRIDGE_PATHS, BridgeFrame, SilentLoad } from "../BridgeProtocol"
import { silentLoad } from "../SilentLoads"
import { boundedText, bridgeHandler } from "./BridgeHttp"
import { mcpHandler } from "./BridgeMcp"
import { createBridgeSessions, type BridgeStore, type BridgeStoreOptions } from "./BridgeSessions"
import { createRuns } from "./HeadlessRuns"
import { refusal } from "./LocalAccess"
import { interceptStream } from "./StreamChaos"
import { popoutHtml } from "./PopoutHtml"

const decodeFrame = Schema.decodeUnknownOption(BridgeFrame)
const decodeSilentLoad = Schema.decodeUnknownOption(SilentLoad)

export { createBridgeStore, type BridgeStore, type BridgeStoreOptions } from "./BridgeSessions"

/**
 * How the bridge keeps events, and whether it accepts headless runs.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface DevtoolsBridgeOptions extends BridgeStoreOptions {
  /** Private development-only bearer token. Do not expose in client environment variables. */
  readonly headless?: { readonly token: string } | undefined
}

const within = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(prefix + "/")

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  })

/** The MCP request as the endpoint sees it, its body already read. Its Origin was
 * checked against this server's own, which the endpoint cannot know in advance. */
const mcpRequest = (request: Request, body: string | undefined) => {
  const headers = new Headers(request.headers)
  headers.delete("origin")
  return new Request(request.url, { method: request.method, headers, body: body ?? null })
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

/**
 * Attaches the bridge to a running Vite dev server and returns a store that reads the
 * one connected tab: empty while none is, and throwing while several are.
 *
 * Explicitly installed by a dev server. No endpoints are registered by the router itself.
 *
 * It listens to the tabs' HMR events, prints the MCP address after Vite's URLs, and
 * answers `BRIDGE_PATHS.devtools` and `BRIDGE_PATHS.mcp` for this machine only: any
 * other request to them gets 403. Headless runs are accepted only with a
 * non-empty `headless.token`.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const attachDevtoolsBridge = (server: ViteDevServer, options: DevtoolsBridgeOptions = {}): BridgeStore => {
  const sessions = createBridgeSessions(options)
  const mcp = mcpHandler(sessions, { path: BRIDGE_PATHS.mcp })
  const bridge = bridgeHandler({
    sessions,
    runs: Option.fromUndefinedOr(options.headless).pipe(
      Option.filter(({ token }) => token.trim().length > 0),
      Option.map(({ token }) => createRuns(token, options.maxEvents)),
    ),
    popoutPage: (url) => Effect.promise(() => server.transformIndexHtml(url, popoutHtml)),
  })
  server.httpServer?.once("close", () => {
    sessions.dispose()
    void mcp.dispose()
    void bridge.dispose()
  })
  printMcpUrl(server)
  for (const name of [
    BRIDGE_EVENTS.event,
    BRIDGE_EVENTS.snapshot,
    BRIDGE_EVENTS.console,
    BRIDGE_EVENTS.reply,
    BRIDGE_EVENTS.disconnect,
  ]) {
    server.ws.on(name, (payload: unknown, client) => sessions.receive(client, name, payload))
  }
  // The terminal is where an agent that never asks the MCP looks. Vite forwards the page's
  // warnings there by itself when an agent started it; its first 8.x releases have no such option.
  const vite: { readonly forwardConsole?: ViteDevServer["config"]["server"]["forwardConsole"] } = server.config.server
  const forwarded = vite.forwardConsole?.logLevels.includes("warn") ?? false
  server.ws.on(BRIDGE_EVENTS.silentLoad, (frame: unknown) => {
    const load = Option.flatMap(decodeFrame(frame), ({ payload }) => decodeSilentLoad(payload))
    if (Option.isSome(load) && !forwarded) server.config.logger.warn(silentLoad(load.value.href), { timestamp: true })
  })

  /** Answers one request for the bridge or MCP, from this machine only. */
  const answer = Effect.fnUntraced(function* (incoming: IncomingMessage, request: Request, isMcp: boolean) {
    const refused = refusal(incoming)
    if (refused !== null) {
      return jsonResponse(403, {
        error: `The devtools bridge only answers this machine's own pages and tools (${refused}).`,
      })
    }
    if (!isMcp) return yield* Effect.promise(() => bridge.handler(request))
    const body =
      request.method === "POST" ? yield* boundedText(HttpServerRequest.fromWeb(request)) : Option.some(undefined)
    if (Option.isNone(body)) {
      return jsonResponse(413, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Payload too large" } })
    }
    return yield* Effect.promise(() => mcp.handler(mcpRequest(request, body.value)))
  })

  server.middlewares.use((incoming: IncomingMessage, outgoing: ServerResponse, next: (error?: unknown) => void) => {
    const url = new URL(incoming.url ?? "", "http://localhost")
    const isMcp = url.pathname === BRIDGE_PATHS.mcp
    if (!isMcp && !within(url.pathname, BRIDGE_PATHS.devtools))
      return interceptStream(incoming, outgoing, next, sessions.streams)
    const request = requestOf(incoming, outgoing, url)
    // Connect middleware is the runtime edge: a failure goes to Vite's error handler.
    Effect.runPromise(answer(incoming, request, isMcp))
      .then((response) => send(response, outgoing, request.signal))
      .catch(next)
  })
  return sessions.store
}

/**
 * The Vite plugin that attaches the bridge to the dev server. It does nothing in a
 * build or a preview.
 *
 * @since 0.1.0
 * @category DevTools
 * @example
 * ```ts
 * import { defineConfig } from "vite-plus"
 * import { routerPlugin } from "@adeptus/core/vite"
 * import { devtoolsBridge } from "@adeptus/devtools/vite"
 *
 * export default defineConfig({ plugins: [devtoolsBridge(), routerPlugin()] })
 * ```
 */
export const devtoolsBridge = (options: DevtoolsBridgeOptions = {}): Plugin => ({
  name: "adeptus:devtools-bridge",
  apply: "serve",
  configureServer(server) {
    attachDevtoolsBridge(server, options)
  },
})
