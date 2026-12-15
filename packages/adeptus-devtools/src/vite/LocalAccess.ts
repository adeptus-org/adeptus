import type { IncomingMessage } from "node:http"

const loopbackAddress = (ip: string | undefined) =>
  ip === "::1" || ip === "::ffff:127.0.0.1" || (ip?.startsWith("127.") ?? false)

const loopbackName = (hostname: string) =>
  hostname === "localhost" ||
  hostname.endsWith(".localhost") ||
  hostname === "[::1]" ||
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)

const forwarded = (name: string) => name === "forwarded" || name === "via" || name.startsWith("x-forwarded-")

/** Why a request may not reach the bridge, or null when it may. */
export type Refusal = "remote" | "host" | "origin" | null

/**
 * The bridge drives a developer's browser tab: only that developer's own machine
 * may reach it. The request must come over loopback, not through a proxy, name a
 * loopback host (which a rebound DNS name cannot), and, when a browser sends it,
 * come from a page of this very server. Vite runs plugin middleware before its
 * own host check, so the bridge checks for itself.
 */
export const refusal = ({ socket, headers }: IncomingMessage): Refusal => {
  if (!loopbackAddress(socket.remoteAddress) || Object.keys(headers).some(forwarded)) return "remote"
  const host = headers.host?.toLowerCase()
  const protocol = "encrypted" in socket && socket.encrypted === true ? "https:" : "http:"
  const url = host === undefined ? null : URL.parse(`${protocol}//${host}`)
  if (url === null || url.host !== host || !loopbackName(url.hostname)) return "host"
  const origin = headers.origin
  if (origin !== undefined && origin !== url.origin) return "origin"
  const site = headers["sec-fetch-site"]
  if (site === "cross-site" || site === "same-site") return "origin"
  return null
}
