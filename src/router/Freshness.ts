/**
 * How long a response may be used, as its server said in standard HTTP headers.
 *
 * A route with `freshness: "http"` takes its timing from the response its loader
 * hands to `respond`, instead of from `staleTime`:
 * - fresh for `max-age` minus `Age` (what a CDN already held it for);
 * - then drawn while it is loaded again behind it, for `stale-while-revalidate`;
 * - past both, not drawn at all: the next read waits for the network.
 * `no-cache` makes it stale at once and never drawn without asking again, and
 * `no-store` keeps it for nobody but the screen that asked.
 *
 * Nothing on the server has to know about the router: these are the headers any
 * API or CDN sends. Without them, the route's `staleTime` applies as before.
 */
export interface Freshness {
  /** Milliseconds it is fresh from now. */
  readonly freshFor: number
  /** Milliseconds after that during which it may be drawn while it loads again. */
  readonly staleFor: number
  /** False for `no-store`. */
  readonly keep: boolean
}

const seconds = (directives: Map<string, string | true>, name: string): number | undefined => {
  const value = directives.get(name)
  if (typeof value !== "string") return undefined
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
}

/** Reads `Cache-Control` and `Age`. Undefined when the response says nothing of its timing. */
export function fromHeaders(headers: Headers): Freshness | undefined {
  const control = headers.get("cache-control")
  if (!control) return undefined
  const directives = new Map<string, string | true>()
  for (const part of control.split(",")) {
    const [name, value] = part.trim().split("=", 2)
    if (name) directives.set(name.toLowerCase(), value?.replace(/^"|"$/g, "") ?? true)
  }
  if (directives.has("no-store")) return { freshFor: 0, staleFor: 0, keep: false }
  const age = Number.parseInt(headers.get("age") ?? "0", 10) || 0
  const maxAge = directives.has("no-cache") ? 0 : seconds(directives, "max-age")
  const swr = seconds(directives, "stale-while-revalidate") ?? 0
  if (maxAge === undefined && !directives.has("stale-while-revalidate")) return undefined
  const fresh = Math.max(0, (maxAge ?? 0) - age)
  // no-cache and must-revalidate: once stale (no-cache: at once) it may not be used
  // without asking the server first, whatever stale-while-revalidate says.
  const staleFor = directives.has("must-revalidate") || directives.has("no-cache")
    ? 0
    : Math.max(0, swr - Math.max(0, age - (maxAge ?? 0)))
  return { freshFor: fresh * 1000, staleFor: staleFor * 1000, keep: true }
}

export const Freshness = { fromHeaders }
