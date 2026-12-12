import type { IncomingMessage, ServerResponse } from "node:http"
import type { Plugin, ViteDevServer } from "vite"
import { Option, Schema } from "effect"
import { RouterEvent } from "../core/journal/Event"
import { RouterInspectionSnapshot } from "../core/inspector/Inspector"
import { BRIDGE_EVENTS, BridgeCommand } from "../core/inspector/BridgeProtocol"
import { Recording } from "../core/replay/Recording"
import { toVitest } from "../core/replay/Codegen"
import { collapseSpans } from "../core/inspector/Trace"

const decodeEvent = Schema.decodeUnknownOption(Schema.toCodecJson(RouterEvent))
const decodeSnapshot = Schema.decodeUnknownOption(Schema.toCodecJson(RouterInspectionSnapshot))
const decodeCommand = Schema.decodeUnknownOption(Schema.toCodecJson(BridgeCommand))
const encodeRecording = Schema.encodeSync(Schema.toCodecJson(Recording))

export interface BridgeStoreOptions {
  readonly maxEvents?: number | undefined
}

/**
 * In-memory store for the Vite devtools bridge: keeps a bounded ring buffer of live
 * browser `RouterEvent`s and the latest `RouterInspectionSnapshot`.
 */
export const createBridgeStore = (options: BridgeStoreOptions = {}) => {
  const maxEvents = Math.max(1, options.maxEvents ?? 2_000)
  const events: Array<RouterEvent> = []
  let snapshot: RouterInspectionSnapshot | null = null

  const pushEvent = (raw: unknown): boolean => {
    const decoded = decodeEvent(raw)
    if (Option.isNone(decoded)) return false
    events.push(decoded.value)
    if (events.length > maxEvents) events.splice(0, events.length - maxEvents)
    return true
  }

  const setSnapshot = (raw: unknown): boolean => {
    const decoded = decodeSnapshot(raw)
    if (Option.isNone(decoded)) return false
    snapshot = decoded.value
    return true
  }

  const getEvents = (since?: number, limit?: number): ReadonlyArray<RouterEvent> => {
    const filtered = since === undefined ? events : events.filter((e) => e.seq > since)
    return limit === undefined ? filtered : filtered.slice(-Math.max(1, limit))
  }

  const getSnapshot = () => snapshot

  const getRecording = (): Recording => {
    const first = events.find((e) => e._tag === "NavigationStarted")
    const start = first?._tag === "NavigationStarted" ? first.href : (snapshot?.href ?? "/")
    return { start, events: [...events] }
  }

  const clear = () => {
    events.length = 0
  }

  return { pushEvent, setSnapshot, getEvents, getSnapshot, getRecording, clear }
}

export type BridgeStore = ReturnType<typeof createBridgeStore>

const readJsonBody = async (req: IncomingMessage): Promise<unknown> => {
  const chunks: Array<Buffer> = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk)
  }
  const text = Buffer.concat(chunks).toString("utf8")
  return text.length === 0 ? {} : JSON.parse(text)
}

const sendJson = (res: ServerResponse, status: number, body: unknown) => {
  res.statusCode = status
  res.setHeader("content-type", "application/json; charset=utf-8")
  res.end(JSON.stringify(body, null, 2))
}

export interface DevtoolsBridgeOptions extends BridgeStoreOptions {
  /** Base HTTP path for the dev bridge API (default: `"__effect_router/devtools"`). */
  readonly basePath?: string | undefined
}

/**
 * Attaches the effect-router devtools bridge to an existing `ViteDevServer`:
 * receives live events & snapshots over Vite WS and exposes JSON/text endpoints for
 * CLIs, test runners, and AI agents.
 */
const MCP_TOOLS = [
  { name: "get_trace", description: "Return recent router journal events and collapsed spans.", inputSchema: { type: "object", properties: { limit: { type: "number" } } } },
  { name: "get_bottleneck", description: "Return the critical path and slowest loader/action bottleneck.", inputSchema: { type: "object", properties: {} } },
  { name: "get_hydration_report", description: "Return SSR hydration decision and streamed late entry settlements.", inputSchema: { type: "object", properties: {} } },
  { name: "navigate", description: "Navigate the live browser tab to a path.", inputSchema: { type: "object", properties: { href: { type: "string" } }, required: ["href"] } },
  { name: "set_chaos_rule", description: "Arm a Chaos Lab rule (delay, hold, or fail) in the live browser tab.", inputSchema: { type: "object", properties: { match: { type: "string" }, delayMillis: { type: "number" }, fail: { type: "string" }, hold: { type: "boolean" } }, required: ["match"] } },
  { name: "invalidate", description: "Invalidate one or more cache keys in the live browser tab.", inputSchema: { type: "object", properties: { keys: { type: "array", items: { type: "string" } } }, required: ["keys"] } },
] as const

export const attachDevtoolsBridge = (server: ViteDevServer, options: DevtoolsBridgeOptions = {}): BridgeStore => {
  const store = createBridgeStore(options)
  const prefix = `/${(options.basePath ?? "__effect_router/devtools").replace(/^\/|\/$/g, "")}`
  const mcpPath = "/__effect_router/mcp"

  server.ws.on(BRIDGE_EVENTS.event, (payload: unknown) => {
    store.pushEvent(payload)
  })
  server.ws.on(BRIDGE_EVENTS.snapshot, (payload: unknown) => {
    store.setSnapshot(payload)
  })

  server.middlewares.use(async (req, res, next) => {
    const rawUrl = req.url ?? ""
    const url = new URL(rawUrl, "http://localhost")
    const method = (req.method ?? "GET").toUpperCase()

    if (url.pathname === mcpPath && method === "POST") {
      try {
        const body = (await readJsonBody(req)) as { readonly id?: unknown; readonly method?: string; readonly params?: Record<string, unknown> }
        const id = body.id ?? null
        if (body.method === "initialize") {
          return sendJson(res, 200, {
            jsonrpc: "2.0",
            id,
            result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "effect-router-devtools", version: "0.1.0" } },
          })
        }
        if (body.method === "tools/list") {
          return sendJson(res, 200, { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } })
        }
        if (body.method === "tools/call") {
          const name = typeof body.params?.name === "string" ? body.params.name : ""
          const args = (body.params?.arguments ?? {}) as Record<string, unknown>
          const events = store.getEvents(undefined, typeof args.limit === "number" ? args.limit : 200)
          if (name === "get_trace") {
            const trace = collapseSpans(events)
            return sendJson(res, 200, { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify({ count: events.length, trace }, null, 2) }] } })
          }
          if (name === "get_bottleneck") {
            const trace = collapseSpans(events)
            return sendJson(res, 200, { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify({ totalMs: trace.totalMs, bottleneck: trace.bottleneck ?? null, criticalPath: trace.criticalPath }, null, 2) }] } })
          }
          if (name === "get_hydration_report") {
            const hydration = events.filter((e) => e._tag === "HydrationDecided" || e._tag === "LateEntrySettled")
            return sendJson(res, 200, { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify({ hydration }, null, 2) }] } })
          }
          if (name === "navigate" && typeof args.href === "string") {
            server.ws.send(BRIDGE_EVENTS.command, { _tag: "Navigate", href: args.href })
            return sendJson(res, 200, { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `Navigated to ${args.href}` }] } })
          }
          if (name === "invalidate" && Array.isArray(args.keys)) {
            server.ws.send(BRIDGE_EVENTS.command, { _tag: "Invalidate", keys: args.keys.map(String) })
            return sendJson(res, 200, { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `Invalidated ${args.keys.length} key(s)` }] } })
          }
          if (name === "set_chaos_rule" && typeof args.match === "string") {
            server.ws.send(BRIDGE_EVENTS.command, {
              _tag: "SetChaosRule",
              rule: {
                id: `mcp-${Date.now()}`,
                target: "loader",
                match: args.match,
                ...(typeof args.delayMillis === "number" ? { delayMillis: args.delayMillis } : {}),
                ...(typeof args.fail === "string" ? { fail: args.fail } : {}),
                ...(args.hold === true ? { hold: true } : {}),
                enabled: true,
              },
            })
            return sendJson(res, 200, { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `Armed chaos rule for ${args.match}` }] } })
          }
          return sendJson(res, 200, { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown MCP tool: ${name}` } })
        }
        return sendJson(res, 200, { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown MCP method: ${String(body.method)}` } })
      } catch (error) {
        return sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: String(error) } })
      }
    }

    if (!rawUrl.startsWith(prefix)) return next()
    const sub = url.pathname.slice(prefix.length) || "/"

    if (method === "GET" && sub === "/journal") {
      const sinceParam = url.searchParams.get("since")
      const limitParam = url.searchParams.get("limit")
      const since = sinceParam !== null && !Number.isNaN(Number(sinceParam)) ? Number(sinceParam) : undefined
      const limit = limitParam !== null && !Number.isNaN(Number(limitParam)) ? Number(limitParam) : undefined
      return sendJson(res, 200, { events: store.getEvents(since, limit) })
    }
    if (method === "DELETE" && sub === "/journal") {
      store.clear()
      return sendJson(res, 200, { cleared: true })
    }
    if (method === "GET" && sub === "/snapshot") {
      return sendJson(res, 200, { snapshot: store.getSnapshot() })
    }
    if (method === "GET" && sub === "/recording") {
      return sendJson(res, 200, encodeRecording(store.getRecording()))
    }
    if (method === "GET" && sub === "/test") {
      res.statusCode = 200
      res.setHeader("content-type", "text/plain; charset=utf-8")
      res.end(toVitest(store.getRecording()))
      return
    }
    if (method === "GET" && sub === "/popout") {
      const html = `<!doctype html>
<html lang="en" style="background:#0E0F12;color-scheme:dark;">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="color-scheme" content="dark" />
  <title>Router devtools</title>
  <style>
    html,body{margin:0;padding:0;height:100%;background:#0E0F12;color:#E8E9ED;color-scheme:dark;overflow:hidden;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}
    .dt-boot{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;gap:10px;color:#666B78;font-size:12px;}
    .dt-boot-dot{width:8px;height:8px;border-radius:50%;background:#8AB4FF;opacity:.75;animation:dt-p 1s ease-in-out infinite alternate;}
    @keyframes dt-p{from{opacity:.35;transform:scale(.85)}to{opacity:1;transform:scale(1)}}
  </style>
</head>
<body style="background:#0E0F12;">
  <div class="dt-boot" aria-hidden="true"><span class="dt-boot-dot"></span><span>Connecting Router devtools…</span></div>
  <script type="module">
    import { Effect, Fiber } from "effect"
    import { Popout } from "effect-router-devtools"
    const params = new URLSearchParams(location.search)
    const fiber = Effect.runFork(
      Effect.scoped(
        Effect.andThen(
          Popout.mountPopout(document, {
            channelName: params.get("channel") || undefined,
            initialTabId: params.get("tab") || undefined,
            onClose: () => window.close(),
          }),
          Effect.never,
        ),
      ),
    )
    window.addEventListener("beforeunload", () => {
      void Effect.runPromise(Fiber.interrupt(fiber))
    }, { once: true })
  </script>
</body>
</html>`
      const transformed = await server.transformIndexHtml(rawUrl, html)
      res.statusCode = 200
      res.setHeader("content-type", "text/html; charset=utf-8")
      res.end(transformed)
      return
    }
    if (method === "POST" && sub === "/command") {
      try {
        const body = await readJsonBody(req)
        const parsed = decodeCommand(body)
        if (Option.isNone(parsed)) {
          return sendJson(res, 400, { error: "Invalid BridgeCommand payload" })
        }
        server.ws.send(BRIDGE_EVENTS.command, body)
        return sendJson(res, 202, { sent: parsed.value._tag })
      } catch (error) {
        return sendJson(res, 400, { error: String(error) })
      }
    }
    return sendJson(res, 404, { error: `Unknown devtools bridge endpoint: ${method} ${sub}` })
  })

  return store
}

/** Vite plugin that exposes the live effect-router devtools bridge on the dev server. */
export const devtoolsBridge = (options: DevtoolsBridgeOptions = {}): Plugin => ({
  name: "effect-router:devtools-bridge",
  apply: "serve",
  configureServer(server) {
    attachDevtoolsBridge(server, options)
  },
})
