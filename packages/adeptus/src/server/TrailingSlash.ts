import { Match, Option } from "effect"

/**
 * Whether a document's address ends in a slash: `"never"` (`/docs/` goes to `/docs`),
 * `"always"` (`/docs` goes to `/docs/`), or `"ignore"`, the default, which serves the
 * address as it came. The root, and an address whose last segment has a dot (a file's
 * name, `/robots.txt`), stay as they are.
 */
export type TrailingSlash = "never" | "always" | "ignore"

/** The address a document request should have instead, by the policy: none when it has it. */
export const canonicalOf = (policy: TrailingSlash, url: URL): Option.Option<URL> => {
  const { pathname } = url
  if (pathname === "/" || /\.[^/]*$/.test(pathname.replace(/\/$/, ""))) return Option.none()
  const slashed = pathname.endsWith("/")
  const moved = Match.value(policy).pipe(
    Match.when("never", () => (slashed ? Option.some(pathname.replace(/\/+$/, "") || "/") : Option.none<string>())),
    Match.when("always", () => (slashed ? Option.none<string>() : Option.some(pathname + "/"))),
    Match.when("ignore", () => Option.none<string>()),
    Match.exhaustive,
  )
  return Option.map(moved, (path) => {
    const to = new URL(url)
    to.pathname = path
    return to
  })
}

/** A permanent redirect that keeps the method: 308, to the address's path and query. */
export const movedTo = (to: URL): Response =>
  new Response(null, {
    status: 308,
    headers: { location: to.pathname + to.search, "cache-control": "public, max-age=3600" },
  })
