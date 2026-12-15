import { Context, Effect, Match as Matching, Option, Schema } from "effect"
import type { HrefBuilder } from "./Href"
import type { AnyRoute } from "./Shapes"
import { RouteNotMounted } from "../errors"
import { linkIn } from "./Links"
import type { RouteTree } from "./TreeTypes"

/** The HTTP status a server answers a redirect with: 302 or 307 for one that may change,
 * 301 or 308 for an address that has moved for good (a cache may keep it), 303 to a GET.
 * The browser's router follows each the same way. */
export const RedirectStatus = /*#__PURE__*/ Schema.Literals([301, 302, 303, 307, 308])
export type RedirectStatus = typeof RedirectStatus.Type

/** A guard's way out to another address: `Route.redirect("/login")`. A load of its own
 * may take it too, once it has read what decides it. Not an error of the route's: the
 * router follows it, never shows it.
 *
 * @since 0.1.0
 * @category Routing
 */
export class Redirect
  extends /*#__PURE__*/ Schema.TaggedError<Redirect>()("Redirect", { href: Schema.String, status: RedirectStatus }) {}

/** The tree the router runs with, as its guards see it: what a redirect to a route
 * finds its address in. Given by the router; none outside one. */
export const CurrentTree = /*#__PURE__*/ Context.Reference<Option.Option<RouteTree>>("adeptus/CurrentTree", {
  defaultValue: () => Option.none(),
})

type Redirecting = HrefBuilder<AnyRoute, Effect.Effect<never, Redirect>> &
  ((href: string) => Effect.Effect<never, Redirect>)

/**
 * `Route.redirect` answered by a server with `status`: `Route.redirectWith(308)("/new")`
 * or `Route.redirectWith(301)(post, { slug })` for an address that has moved for good.
 *
 * @since 0.2.0
 * @category Routing
 */
export const redirectWith =
  (status: RedirectStatus): Redirecting =>
  (target: string | AnyRoute, ...args: ReadonlyArray<unknown>) =>
    Matching.value(target).pipe(
      Matching.when(Matching.string, (href) => Effect.fail(new Redirect({ href, status }))),
      Matching.orElse((route) =>
        Effect.flatMap(CurrentTree, (tree) =>
          Option.match(tree, {
            onNone: () => Effect.die(new RouteNotMounted({ routeId: route.id })),
            onSome: (mounted) => linkIn(mounted, route, ...args),
          }),
        ).pipe(
          Effect.orDie,
          Effect.flatMap((href) => Effect.fail(new Redirect({ href, status }))),
        ),
      ),
    )

/**
 * Leads elsewhere instead of opening the route: a click ends at the address with no
 * entry of the guarded address in the history; Back or a reload replace it; a
 * server answers 302 (`Route.redirectWith` says another status). A load that is an
 * Effect of its own leads elsewhere the same way, by failing with it once it has read
 * the datum that says so. An SSR loader returns a 302 without running the target
 * route. The address is a string, or a route of the app with its params
 * and `{ search }`, typed by it: `Route.redirect(login, { search: { next } })`, its
 * address where the router's tree mounts it. A route the tree does not mount, or
 * params its schema will not encode, are a bug of the app's: a defect.
 *
 * @since 0.1.0
 * @category Routing
 */
export const redirect: Redirecting = redirectWith(302)
