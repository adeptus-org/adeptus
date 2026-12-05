import { Effect, Scope } from "effect"
import type { RouteNotFound } from "./errors"
import type { AnyRoute, ErrorViewProps, LinkStatus, View, ViewTools } from "./Route"
import type { Router, RouterState } from "./Router"

export interface OutletOptions {
  /** For an address no route matches (only seen on a first load). */
  readonly notFound: View<ViewTools & { readonly error: RouteNotFound }>
  /** For a route with no `errorView` of its own. */
  readonly errorView: View<ErrorViewProps<unknown>>
  /** The first screen while its data loads, and an `immediate` commit for a route
   * with no `loadingView` of its own. */
  readonly loadingView: View<ViewTools>
  /** After a new screen is put in the outlet: to set the title, for instance. */
  readonly onScreen?: (outlet: HTMLElement) => void
}

/**
 * Draws each route's `view`, `errorView` or `loadingView` into `outlet`.
 *
 * A new screen replaces what the outlet holds. The same screen updated in place
 * (a resource arriving, the data loaded again behind a stale copy, the visit
 * written) calls the listeners its view gave to `onUpdate` instead, so what the
 * view holds of its own, a field being typed in or an open section, stays.
 */
export const mount = <Rt extends AnyRoute>(
  router: Router<Rt>,
  outlet: HTMLElement,
  options: OutletOptions,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function*() {
    const run = Effect.runForkWith(yield* Effect.context<never>())
    let shown = -1
    let updates: Array<(next: { data: unknown; resources: unknown; visit: unknown }) => void> = []
    let links: Array<{ href: string; key: string | undefined; listener: (state: LinkStatus) => void; last: string }> = []

    const tell = (link: (typeof links)[number], state: RouterState<Rt>) => {
      const found = router.link(state, link.href, link.key)
      const next: LinkStatus = { status: found.status, message: found.error?.message ?? null }
      const said = `${next.status}\u0000${next.message}`
      if (said === link.last) return
      link.last = said
      link.listener(next)
    }

    const tools = (href: string): ViewTools => ({
      url: new URL(href, location.origin),
      linkState: (to, key, listener) => {
        const link = { href: to, key, listener, last: "" }
        links.push(link)
        tell(link, router.snapshot())
      },
      navigate: (to, navigateOptions) => run(Effect.ignore(router.navigate(to, navigateOptions))),
      cache: {
        update: (key, change) => run(router.cache.update(key, change)),
        invalidate: (key) => run(router.cache.invalidate(key)),
      },
    })

    const draw = (state: RouterState<Rt>) => {
      const screen = state.screen
      if (screen.screenId === shown) {
        if (screen._tag === "Ready") {
          for (const listener of updates) {
            listener({ data: screen.data, resources: screen.resources, visit: screen.visit })
          }
        }
        for (const link of links) tell(link, state)
        return
      }
      shown = screen.screenId
      updates = []
      links = []
      const route = router.routes.find((candidate) => candidate.id === screen.routeId)
      const base = tools(screen.href)
      let node: Node
      switch (screen._tag) {
        case "NotFound":
          node = options.notFound({ ...base, error: screen.error })
          break
        case "Loading":
          node = route?.views.loadingView
            ? route.views.loadingView({ ...base, params: screen.params })
            : options.loadingView(base)
          break
        case "Failed":
        case "Invalid":
          node = (route?.views.errorView ?? options.errorView)({
            ...base,
            error: screen.error,
            retry: screen._tag === "Failed" ? () => run(router.reload) : null,
          })
          break
        case "Ready":
          node = route?.views.view
            ? route.views.view({
              ...base,
              dataKey: screen.key,
              params: screen.params,
              data: screen.data,
              resources: screen.resources,
              visit: screen.visit,
              setVisit: (visit: never) => run(router.setVisit(route as Rt, visit)),
              onUpdate: (listener: (typeof updates)[number]) => updates.push(listener),
            })
            : document.createComment(`route ${screen.routeId} has no view`)
      }
      outlet.replaceChildren(node)
      outlet.dataset.route = screen.routeId ?? "none"
      options.onScreen?.(outlet)
    }

    draw(router.snapshot())
    const stop = router.subscribe(draw)
    yield* Effect.addFinalizer(() => Effect.sync(() => stop()))
  })

export const Outlet = { mount }
