import type { IncomingMessage } from "node:http"
import { header, limit, stages, timingFrom, type ServerTiming } from "../core/journal/ActionTiming"
import { timingKey, type Observer } from "../server/ActionTiming"
import { actionMediaType } from "../core/route/FormAction"

export function localHost(host: string | boolean | undefined) {
  return host === undefined || host === false || host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]"
}
const loopback = (ip?: string) => ip === "::1" || ip === "127.0.0.1" || ip === "::ffff:127.0.0.1"

type Socket = Pick<IncomingMessage["socket"], "remoteAddress" | "localAddress" | "localPort">

function direct(url: URL, socket: Socket, names: Iterable<string>) {
  const { remoteAddress, localAddress, localPort } = socket
  if (!loopback(remoteAddress) || !loopback(localAddress) || !localHost(url.hostname)) return false
  if (Number(url.port || (url.protocol === "https:" ? 443 : 80)) !== localPort) return false
  for (const key of names) {
    if (key === "forwarded" || key === "via" || key.startsWith("x-forwarded-")) return false
  }
  return true
}

// Vite middlewares run before the built-in Host check. The local CLI has no
// Origin, but an Origin supplied by a browser must match this exact listener.
export function privateBridge({ socket, headers }: Pick<IncomingMessage, "socket" | "headers">) {
  if (!headers.host) return false
  const protocol = "encrypted" in socket && socket.encrypted ? "https:" : "http:"
  const url = URL.parse(protocol + "//" + headers.host)
  return !!url && url.host === headers.host.toLowerCase() &&
    direct(url, socket, Object.keys(headers)) && (!("origin" in headers) || headers.origin === url.origin)
}

/** A request for the devtools bridge or MCP endpoint that does not come from this
 * machine's loopback listener: refused, whatever host Vite listens on. */
export function bridgeRefused(req: Pick<IncomingMessage, "url" | "socket" | "headers">) {
  const path = URL.parse(req.url ?? "", "http://localhost")?.pathname
  return path !== undefined && /^\/__adeptus\/(?:mcp|devtools)(?:\/|$)/.test(path) && !privateBridge(req)
}

/** Only an enhanced same-origin form on the local development socket.
 * Do not infer trust from Host, Origin or a DevTools header alone. */
export function eligible(request: Request, incoming: { readonly socket: Socket }) {
  const url = new URL(request.url)
  const { headers } = request
  return request.method === "POST" && headers.get(header) === "1" &&
    headers.get("host")?.toLowerCase() === url.host &&
    headers.get("origin") === url.origin && headers.get("sec-fetch-site") === "same-origin" &&
    headers.get("accept") === actionMediaType && direct(url, incoming.socket, headers.keys())
}

const round = (time: number) => Math.round(time * 1000) / 1000

/** One response carries its own bounded measurements. There is no server-side
 * history endpoint, global event stream, shared cookie or correlation key. */
export function observe(request: Request) {
  const start = performance.now()
  const slots: Array<ServerTiming["phases"][number] | undefined> = []
  let active = false
  let nested = 0
  const recorder: Observer = {
    activate: () => { active = true },
    begin: phase => {
      if (!active || slots.length >= limit) return () => {}
      // Reserve room for the built-in stages even with many nested operations.
      if ((phase === "service" || phase === "external" || phase === "database") && nested++ >= limit - stages.length) return () => {}
      // Reserve in start order. Parallel operations may end in another order.
      const index = slots.push(undefined) - 1
      const at = performance.now()
      return () => {
        slots[index] = { phase, startMs: round(at - start), durationMs: round(performance.now() - at) }
      }
    },
  }
  Object.defineProperty(request, timingKey, { value: recorder, configurable: true })
  return (response?: Response) => {
    Reflect.deleteProperty(request, timingKey)
    if (!active || !response || !slots.length) return
    active = false
    const phases = slots.filter(phase => phase !== undefined)
    const value = JSON.stringify({ totalMs: round(performance.now() - start), phases })
    if (!timingFrom(value)) return
    // Keep instrumentation best effort for a host returning immutable headers.
    try {
      response.headers.set("cache-control", "private, no-store")
      response.headers.set(header, value)
    } catch { /* preserve the application response */ }
  }
}
