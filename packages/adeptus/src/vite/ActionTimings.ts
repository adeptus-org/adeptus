import type { IncomingMessage } from "node:http"
import { header, queryHeader } from "../core/journal/ActionTiming"
import { actionMediaType } from "../core/route/FormAction"

export function localHost(host: string | boolean | undefined) {
  return (
    host === undefined ||
    host === false ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]"
  )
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
  return (
    !!url &&
    url.host === headers.host.toLowerCase() &&
    direct(url, socket, Object.keys(headers)) &&
    (!("origin" in headers) || headers.origin === url.origin)
  )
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
  return (
    request.method === "POST" &&
    headers.get(header) === "1" &&
    headers.get("host")?.toLowerCase() === url.host &&
    headers.get("origin") === url.origin &&
    headers.get("sec-fetch-site") === "same-origin" &&
    headers.get("accept") === actionMediaType &&
    direct(url, incoming.socket, headers.keys())
  )
}

/** The request as the entry sees it: asking for its timings only when it may, on this
 * machine's own loopback listener with timings on. The entry reads them from its spans. */
export function unlessEligible(
  request: Request,
  incoming: { readonly socket: Socket },
  timings: boolean,
  queries = false,
) {
  if (!timings || !eligible(request, incoming)) request.headers.delete(header)
  const { headers } = request
  if (headers.has(queryHeader)) {
    const url = new URL(request.url)
    if (
      !queries ||
      request.method !== "GET" ||
      headers.get(queryHeader) !== "1" ||
      headers.get("accept") !== "application/json" ||
      headers.get("host")?.toLowerCase() !== url.host ||
      (headers.has("origin") && headers.get("origin") !== url.origin) ||
      headers.get("sec-fetch-site") !== "same-origin" ||
      !direct(url, incoming.socket, headers.keys())
    )
      headers.delete(queryHeader)
  }
  return request
}
