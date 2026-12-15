import { Option } from "effect"
import type { MountedRoute } from "./Shapes"

/** The name of the param a path's part stands for, if it is one (`:id`). */
export const paramName = (part: string): Option.Option<string> =>
  Option.map(
    Option.liftPredicate(part, (text) => text.startsWith(":")),
    (text) => text.slice(1),
  )

/** Empty segments are significant in both the pattern and the address. */
export const segments = (path: string): ReadonlyArray<string> => path.split("/")

export interface Selected {
  readonly route: MountedRoute
  readonly parts: ReadonlyArray<string>
}

interface Selection {
  readonly layouts: ReadonlyArray<Selected>
  readonly page: Selected
}

const score = (parts: ReadonlyArray<string>) => parts.map((part) => (part.startsWith(":") ? "1" : "2")).join("")

export const rank = (routes: ReadonlyArray<MountedRoute>): ReadonlyArray<MountedRoute> =>
  [...routes].sort((a, b) => score(segments(b.path)).localeCompare(score(segments(a.path))))

/** The pattern of each page is absolute. Its layouts travel with it whichever other
 * pages compete for that address. An empty layout contributes no candidate. */
const branches = (routes: ReadonlyArray<MountedRoute>, layouts: ReadonlyArray<Selected>): Array<Selection> =>
  routes.flatMap((route) => {
    if (route.role === "Page") return [{ layouts, page: { route, parts: segments(route.path) } }]
    const parts = route.path === "/" ? [""] : segments(route.path)
    return branches(route.children, [...layouts, { route, parts }])
  })

/** The pages of a frozen list of routes, ranked once: a cache of a pure function of an
 * immutable value, which holds nothing else and goes with the list. Kept by identity, as
 * the list is the tree's own and no two trees share one; a list that is not frozen may
 * still change, and is ranked anew each time. */
const compiled = new WeakMap<ReadonlyArray<MountedRoute>, ReadonlyArray<Selection>>()

const pagesOf = (routes: ReadonlyArray<MountedRoute>): ReadonlyArray<Selection> => {
  const existing = compiled.get(routes)
  if (existing) return existing
  const pages = branches(routes, []).sort((a, b) => score(b.page.parts).localeCompare(score(a.page.parts)))
  // Canonical roots and all their mounted descendants are immutable. Callers can
  // also pass a temporary list of mounted routes, whose membership may change.
  if (Object.isFrozen(routes)) compiled.set(routes, pages)
  return pages
}

export const chainOf = (routes: ReadonlyArray<MountedRoute>, actual: ReadonlyArray<string>): Option.Option<Selection> =>
  Option.fromUndefinedOr(
    pagesOf(routes).find(
      ({ page: { parts } }) =>
        parts.length === actual.length && parts.every((part, i) => part.startsWith(":") || part === actual[i]),
    ),
  )

export const selectRoute = (routes: ReadonlyArray<MountedRoute>, pathname: string): Option.Option<Selection> =>
  chainOf(routes, segments(pathname))
