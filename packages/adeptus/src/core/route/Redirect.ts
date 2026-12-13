import { Context, Effect, Match as Matching, Option, Schema } from "effect"
import type { HrefBuilder } from "./Href"
import type { AnyRoute } from "./Shapes"
import { RouteNotMounted } from "../errors"
import { linkIn } from "./Links"
import type { RouteTree } from "./TreeTypes"

/** A guard's way out to another address: `Route.redirect("/login")`. A load of its own
 * may take it too, once it has read what decides it. Not an error of the route's: the
 * router follows it, never shows it. */
export class Redirect extends Schema.TaggedError<Redirect>()("Redirect", { href: Schema.String }) {}

/** The tree the router runs with, as its guards see it: what a redirect to a route
 * finds its address in. Given by the router; none outside one. */
export const CurrentTree = Context.Reference<Option.Option<RouteTree>>("adeptus/CurrentTree", {
  defaultValue: () => Option.none(),
})

/**
 * Leads elsewhere instead of opening the route: a click ends at the address with no
 * entry of the guarded address in the history; Back or a reload replace it; a
 * server answers 302. A load that is an Effect of its own leads elsewhere the same way,
 * by failing with it once it has read the datum that says so. An SSR loader
 * returns a 302 without running the target route. The address is a string, or a route of the app with its params
 * and `{ search }`, typed by it: `Route.redirect(login, { search: { next } })`, its
 * address where the router's tree mounts it. A route the tree does not mount, or
 * params its schema will not encode, are a bug of the app's: a defect.
 */
export const redirect: HrefBuilder<AnyRoute, Effect.Effect<never, Redirect>>
  & ((href: string) => Effect.Effect<never, Redirect>) = (target: string | AnyRoute, ...args: ReadonlyArray<unknown>) => {
  return Matching.value(target).pipe(
    Matching.when(Matching.string, (href) => Effect.fail(new Redirect({ href }))),
    Matching.orElse((route) =>
      Effect.flatMap(CurrentTree, (tree) =>
        Option.match(tree, {
          onNone: () => Effect.die(new RouteNotMounted({ routeId: route.id })),
          onSome: (mounted) => linkIn(mounted, route, ...args),
        })).pipe(Effect.orDie, Effect.flatMap((href) => Effect.fail(new Redirect({ href }))))
    ),
  )
}
