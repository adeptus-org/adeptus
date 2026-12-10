import { Boolean as Bool, Cause, Context, Effect, Layer, Match as Matching, Option, Schema, Scope } from "effect"
import type { Tracer } from "effect"
import type { HrefBuilder } from "./Href"
import type { AnyRoute, MountedRoute } from "./Shapes"
import { RouteNotMounted } from "../errors"
import { appServices } from "../effect/services"
import type { Values } from "./Schemas"
import { linkIn } from "./Links"
import type { RouteTree } from "./TreeTypes"

/** A guard's way out to another address: `Route.redirect("/login")`. A load of its own
 * may take it too, once it has read what decides it. Not an error of the route's: the
 * router follows it, never shows it. */
export class Redirect extends Schema.TaggedError<Redirect>()("Redirect", { href: Schema.String }) {}

/** The tree the router runs with, as its guards see it: what a redirect to a route
 * finds its address in. Given by the router; none outside one. */
export const CurrentTree = Context.Reference<Option.Option<RouteTree>>("effect-router/CurrentTree", {
  defaultValue: () => Option.none(),
})

/**
 * Leads elsewhere instead of opening the route: a click ends at the address with no
 * entry of the guarded address in the history; Back or a reload replace it; a
 * server answers 302. A load that is an Effect of its own leads elsewhere the same way,
 * by failing with it once it has read the datum that says so; a server runs no such
 * load, so that one is followed in the browser. The address is a string, or a route of the app with its params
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

/** What a guard is handed: the address of the route it guards, decoded with its schemas. */
export interface GuardContext {
  /** Ends with this attempt's render, abandonment or interruption. For actions it
   * ends with the run; on the server it lasts through the response body. */
  readonly scope: Scope.Scope
  /** Owns services supplied by this guard. Borrowed by dependent loads and actions
   * and by the mounted branch. On the server this is the request scope. */
  readonly branchScope: Scope.Scope
  readonly url: URL
  readonly params: Values
  readonly search: Values
}

/**
 * Runs before a route's branch loads anything: it lets it open, giving services to
 * what comes after it (the next guards, the route's load, resources and actions, and
 * its children's), fails with a typed error (shown as a load's, at its origin or its
 * destination), or redirects (`Route.redirect`).
 */
export interface Guard<Out, E, In> {
  readonly _tag: "Guard"
  readonly run: (context: GuardContext) => Effect.Effect<Context.Context<Out>, E | Redirect, In>
}
export type AnyGuard = Guard<never, unknown, unknown>
export type Guards = ReadonlyArray<AnyGuard>

/** A guard from an Effect that gives the services it opens the branch with, or from a
 * function of the address it guards. */
export const guard = <Out, E, In>(
  run: Effect.Effect<Context.Context<Out>, E, In> | ((context: GuardContext) => Effect.Effect<Context.Context<Out>, E, In>),
): Guard<Out, E, In> => Object.freeze({
  _tag: "Guard",
  run: Matching.value(run).pipe(Matching.when(Effect.isEffect, (effect) => () => effect), Matching.orElse((made) => made)),
})

/** A Layer a route provides, as the step of its branch that builds it: in the scope of
 * its level, after the route's guards (it may use what they gave), kept while the
 * level stays on screen and released with it. Not a guard of the app's: the router's
 * own reading of `provides`, which shares the guards' lifetime and nothing else. */
export type Provision<L extends Layer.Any> = Guard<Layer.Success<L>, Layer.Error<L>, Layer.Services<L> | Scope.Scope>

/** Each Layer of a route's `provides`, in its order, as the step that builds it. */
export type Provisions<P extends ReadonlyArray<Layer.Any>> = { readonly [K in keyof P]: Provision<P[K]> }

/** Builds a provided Layer in the scope the router hands its branch's steps: the level's. */
export const provision = <ROut, E, RIn>(layer: Layer.Layer<ROut, E, RIn>): Guard<ROut, E, RIn | Scope.Scope> =>
  guard(Layer.build(layer))

/** How a branch's guards went: open, with the services they gave; led elsewhere; or
 * refused, at the route whose guard refused, with its error (a defect is `Cause`). A
 * union of Effects' outcomes, not data: it carries a context. */
export type GuardOutcome<Services = never> =
  | { readonly _tag: "Open"; readonly context: Context.Context<Services> }
  | { readonly _tag: "Redirect"; readonly href: string; readonly at: MountedRoute }
  | { readonly _tag: "Refused"; readonly at: MountedRoute; readonly cause: Cause.Cause<unknown> }

/** A route of a branch to guard, with its address decoded. */
export interface GuardedRoute {
  readonly route: MountedRoute
  readonly params: Values
  readonly search: Values
}

/**
 * Runs the guards of a branch (its layouts, outermost first, then its page), each with
 * what the ones before it gave over `start`. `reuse` gives what a route's guards gave
 * before, when it may be kept (a layout that stays, for the same session): its guards
 * do not run again. `passed` is told what each route's guards gave, for that reuse.
 */
export const runGuards = Effect.fn("Route.runGuards")(function*<Services>(
  branch: ReadonlyArray<GuardedRoute>,
  url: URL,
  start: Context.Context<Services>,
  reuse: (at: GuardedRoute) => Context.Context<Services> | undefined = () => undefined,
  passed: (at: GuardedRoute, context: Context.Context<Services>) => void = () => undefined,
  scopeFor: (at: GuardedRoute) => Scope.Scope | undefined = () => undefined,
): Effect.fn.Return<GuardOutcome<Services>, never, Scope.Scope> {
  const scope = yield* Effect.scope
  /** One guard, with what the ones before it gave. Fails with how the branch ends,
   * if it does not pass. */
  const guarding = (at: GuardedRoute, branchScope: Scope.Scope) => (context: Context.Context<Services>, one: AnyGuard) => {
    // GuardsNeed checks declaration order. After mounting, the heterogeneous list
    // erases R, but this context includes everything the preceding guards supplied.
    const run = one.run({ scope, branchScope, url, params: at.params, search: at.search }) as
      Effect.Effect<Context.Context<never>, unknown, Services | Scope.Scope>
    return Effect.provide(run, Context.add(context, Scope.Scope, branchScope)).pipe(Effect.matchCauseEffect({
      // What the guard gives, never the Scope or the span it ran with: a guard that
      // hands back its whole context would give them to every load after it.
      onSuccess: (given) => Effect.succeed(Context.merge(context, appServices(given))),
      onFailure: (cause) => Bool.match(Cause.hasInterruptsOnly(cause), {
        onTrue: () => Effect.interrupt,
        onFalse: () => Effect.fail(stopped(at.route, cause)),
      }),
    }))
  }
  /** A route's guards, in order: or what they gave before, when it may be kept. */
  const through = (context: Context.Context<Services>, at: GuardedRoute) =>
    Option.match(Option.fromNullishOr(reuse(at)), {
      onSome: (kept) => Effect.succeed(kept),
      onNone: () => Effect.reduce(at.route.guards, () => context, guarding(at, scopeFor(at) ?? scope)),
    }).pipe(Effect.tap((given) => Effect.sync(() => passed(at, given))))
  return yield* Effect.reduce(branch, () => start, through).pipe(
    Effect.match({
      onSuccess: (context): GuardOutcome<Services> => ({ _tag: "Open", context }),
      onFailure: (outcome) => outcome,
    }),
  )
})

/** How a guard that did not pass ends its branch: led elsewhere, if it failed with a
 * `Redirect`, or refused, with whatever else it failed or died with. */
const stopped = (at: MountedRoute, cause: Cause.Cause<unknown>): Exclude<GuardOutcome, { readonly _tag: "Open" }> =>
  Option.match(Option.filter(Cause.findErrorOption(cause), Schema.is(Redirect)), {
    onSome: (redirect) => ({ _tag: "Redirect", href: redirect.href, at }),
    onNone: () => ({ _tag: "Refused", at, cause }),
  })

type GuardOut<G> = G extends Guard<infer Out, unknown, unknown> ? Out : never
export type GuardError<G extends AnyGuard> = Exclude<Effect.Error<ReturnType<G["run"]>>, Redirect>
type GuardIn<G> = G extends AnyGuard ? Exclude<Effect.Services<ReturnType<G["run"]>>, Scope.Scope> : never
/** A service is available if a required position provides it in every variant of that guard. */
type Provides<G extends Guards, Service> = G extends readonly [infer Head extends AnyGuard, ...infer Tail extends Guards]
  ? [Head] extends [Guard<Service, unknown, unknown>] ? true : Provides<Tail, Service>
  : false
/** Keep only services guaranteed by every possible tuple. A plain array may be empty. */
export type GuardsGive<G extends Guards, Service = Exclude<GuardOut<G[number]>, Scope.Scope | Tracer.ParentSpan>> = Service extends unknown
  ? false extends Provides<G, Service> ? never : Service
  : never
/** What the guards of a route need, in their order: each may use what those before it give. */
export type GuardsNeed<G extends Guards, Given = never> = G extends readonly [infer Head extends AnyGuard, ...infer Tail extends Guards]
  ? Exclude<GuardIn<Head>, Given> | GuardsNeed<Tail, Given | GuardsGive<readonly [Head]>>
  : Exclude<GuardIn<G[number]>, Given>
