/**
 * The app with Promises: `start` mounts it on the document with the default platform
 * and gives back an `App` whose methods return Promises, for code that is not Effect.
 * Built over `WebRouter.layer` and `WebRouter.platform`.
 */
import * as ActionState from "../core/router/actions/ActionState"
import { Boolean as Bool, Cause, Context, Effect, Exit, Layer, ManagedRuntime, MutableRef, Schema, Scope } from "effect"
import type { Blocker } from "../core/Navigation"
import type { Loads } from "../core/loads/Loads"
import * as Session from "../core/Session"
import { define } from "../dom/DefineApp"
import { layout } from "../dom/DefinePage"
import { SessionIdentity } from "../core/Session"
import type { Navigator } from "../core/router/Router"
import type { ActionRunOf, Committed, DocumentLoad, RouterState } from "../core/router/screen/State"
import type { ActionResultOf, AnyRoute, AsLayout, ErrorOf, IntentOf, RouteTree } from "../core/route/Route"
import type { InvalidHref, NavigationAborted } from "../core/errors"
import type { OriginError } from "../core/router/screen/State"
import type { Definition } from "../dom/Definition"
export type { Definition, RoutesOfApp } from "../dom/Definition"
export type { PagesOf } from "../dom/DomView"
export type { Screens } from "../dom/defaults"

import type { Dom } from "../dom/Dom"
import { WebRouter } from "./WebRouter"
import { HotPages } from "./HotPages"
import type { Replaced } from "./HotPages"
import type { Options, PlatformOptions } from "./WebRouter"

// The same, with Promises -----------------------------------------------------

/** The services of the loaders, for `start`: required when the routes need any. */
type Provide<S> = [S] extends [never]
  ? { readonly provide?: Layer.Layer<never, unknown, never> }
  : { readonly provide: Layer.Layer<S, unknown, never> }

type StartPlatform<Routes extends AnyRoute, CE, CR> = Options<Routes> &
  PlatformOptions<CE, CR> & {
    /** The session the router follows (`Session.fromRef`, say). None: `Session.anonymous`. */
    readonly session?: Layer.Layer<SessionIdentity, unknown, never>
    /** Optional Devtools layer (`Devtools.layer({ root, bridge: import.meta.hot })`),
     * provided with `WebRouter.platform(...)` so callers don't need to drop down to `WebRouter.layer`. */
    readonly devtools?: Layer.Layer<never, unknown, Dom> | undefined
  }

/** What `start` reads: `WebRouter.layer`'s options and `WebRouter.platform`'s, the
 * `session` the router follows, an optional `devtools` Layer, and `provide`, the
 * services the app's loaders and pages ask for (required when they ask for any).
 *
 * @since 0.1.0
 * @category Hosting
 */
export type StartOptions<Routes extends AnyRoute, Services = never, PR = never, CE = never, CR = Loads> = StartPlatform<
  Routes,
  CE,
  CR
> &
  Provide<Services | PR | Exclude<CR, Loads>>

/** What `navigate` rejects with: the navigation was replaced, or failed at its origin.
 *
 * @since 0.1.0
 * @category Errors
 */
export type NavigateError<Rt extends AnyRoute> = NavigationAborted | InvalidHref | OriginError<ErrorOf<Rt>>

/** Declare pages and shared layouts for the web router and server renderer.
 *
 * @since 0.1.0
 * @category Hosting
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { App, Page } from "@adeptus/core/web"
 *
 * const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Projects") })
 * const project = Page.define({
 *   path: "/projects/:id",
 *   params: { id: Schema.String },
 *   view: (page, { el }) => el("h1", {}, page.params.id),
 * })
 * export const app = App.define({ pages: [home, project] })
 * ```
 */
export const App = {
  define,
  /** A layout shared by the pages under its path: `Page.define`'s options with `pages`,
   * drawn around the active child (`ui.outlet()`). Child paths are absolute; a page at
   * the layout's own path is its index.
   *
   * A layout can load its own data. As with `Page.define`, a query renders
   * on the server by default. Use `ssr: true` and `load.success` for an Effect
   * loader. Setting `ssr: false` here defers every matching child to the browser.
   *
   * @since 0.1.1
   * @category Hosting
   * @example
   * ```ts
   * import { App, Page } from "@adeptus/core/web"
   *
   * const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Trails") })
   * export const shell = App.layout({
   *   path: "/",
   *   pages: [home],
   *   view: (_, ui) => ui.el("main", {}, ui.outlet()),
   * })
   * ```
   */
  layout,
}

/** The router of `start`, with Promises. */
export interface App<Rt extends AnyRoute, Tree extends RouteTree<Rt> = RouteTree<Rt>> {
  /** The Effect service under it, its `Navigator`, for whoever wants it. */
  readonly router: Navigator<Rt, Tree>
  /** Resolves once the screen is committed (or the address is left to the browser);
   * rejects with a `NavigateError`. */
  readonly navigate: (
    href: string,
    options?: { readonly key?: string; readonly history?: "auto" | "push" | "replace" },
  ) => Promise<Committed | DocumentLoad>
  /** Runs one action of a route by its name (`router.act`), typed by it. */
  readonly act: <R extends Rt, K extends IntentOf<R>>(
    route: R,
    intent: K,
    href: string,
    fields?: Readonly<Record<string, string>>,
  ) => Promise<ActionResultOf<R, K>>
  readonly back: () => Promise<void>
  readonly forward: () => Promise<void>
  readonly reload: () => Promise<void>
  /** Refuses the navigations `blocker` says to (`router.block`) until the function it
   * gives back is called. */
  readonly block: (blocker: Blocker) => () => void
  readonly subscribe: (listener: (state: RouterState<Rt>) => void) => () => void
  /** Resolves once the first screen is drawn: its data is here, or its loading or
   * error screen is shown. */
  readonly firstScreen: () => Promise<void>
  /** The latest action sent by an element (a button, or a form), now: typed by the
   * actions of the routes. */
  readonly actionState: (source: Element) => ActionRunOf<Rt> | null
  /** Calls `listener` now and whenever the latest action sent by an element changes. */
  readonly onAction: (source: Element, listener: (run: ActionRunOf<Rt> | null) => void) => () => void
  readonly snapshot: () => RouterState<Rt>
  /** Draws the screen on display with another load of the app's code (its `app`
   * export, once `src/app.ts` or a module it imports changed, in development): its
   * pages replace these when its routes keep the same contract, and the router, its
   * store, what is typed and the scroll stay. Resolves `reload` when the routes changed,
   * or the pages could not be drawn: only loading the document again shows them, and
   * `superseded` when another load, asked for after this one, is drawn instead. */
  readonly replace: (next: unknown) => Promise<Replaced>
  /** Closes its scope: the outlet is unmounted, and its listeners and fibers stop. */
  readonly dispose: () => Promise<void>
}

/** The app was disposed: its router is gone, and what was asked of it is not done.
 *
 * @since 0.1.0
 * @category Errors
 */
export class AppDisposed extends /*#__PURE__*/ Schema.TaggedError<AppDisposed>()("AppDisposed", {}) {
  override get message() {
    return "The app is disposed: its router no longer answers."
  }
}

/**
 * `WebRouter.layer` with Promises, for an app that does not use Effect: builds the
 * layer on `WebRouter.platform` (its options are the same), in a scope of its own,
 * with `provide`'s services and the `session` given (none: `Session.anonymous`), and
 * resolves once the outlet is mounted and the router hears navigations. Building
 * a supplied layer may reject with its acquisition error. A default platform
 * reports `NavigationUnsupported` when the browser has no Navigation API.
 *
 * @since 0.1.0
 * @category Hosting
 * @example
 * ```ts
 * import { App, Page, start } from "@adeptus/core/web"
 *
 * const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Home") })
 * const about = Page.define({ path: "/about", view: (_, { el }) => el("h1", {}, "About") })
 * const app = App.define({ pages: [home, about] })
 *
 * const running = await start(app, { root: "#app" })
 * await running.navigate("/about")
 * ```
 */
export function start<
  Routes extends AnyRoute,
  Services,
  Reads,
  PR = never,
  Layouts extends AnyRoute = never,
  Self = unknown,
  CE = never,
  CR = Loads,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: StartOptions<Routes, Services, PR, CE, CR>,
): Promise<App<Routes | AsLayout<Layouts>, RouteTree<Routes, Services, Reads, Layouts>>>
export async function start<
  Routes extends AnyRoute,
  Services,
  Reads,
  PR = never,
  Layouts extends AnyRoute = never,
  Self = unknown,
  CE = never,
  CR = Loads,
>(
  ...args:
    | [
        Definition<Routes, never, Reads, never, Layouts, Self>,
        StartPlatform<Routes, CE, Loads> & { readonly provide?: undefined },
      ]
    | [
        Definition<Routes, Services, Reads, PR, Layouts, Self>,
        StartPlatform<Routes, CE, CR> & { readonly provide: Layer.Layer<Services | PR | Exclude<CR, Loads>, unknown> },
      ]
): Promise<App<Routes | AsLayout<Layouts>, RouteTree<Routes, Services, Reads, Layouts>>> {
  const [app, options] = args
  // An app started without a provider must have no outstanding requirements.
  type Supplied = Extract<
    typeof args,
    [unknown, { readonly provide: Layer.Layer<Services | PR | Exclude<CR, Loads>, unknown> }]
  >
  const supplied = (entry: typeof args): entry is Supplied => entry[1].provide !== undefined
  const mount = () => {
    const session = options.session ?? Session.anonymous
    const devtools = options.devtools ?? Layer.empty
    if (supplied(args)) {
      return Layer.flatMap(args[1].provide, (context) => {
        const services = Layer.succeedContext(context)
        return WebRouter.layer(args[0], args[1]).pipe(
          Layer.provide(devtools),
          Layer.provide(services),
          Layer.provide(session),
          Layer.provide(WebRouter.platform(args[1]).pipe(Layer.provide(services))),
        )
      })
    }
    return WebRouter.layer(args[0], args[1]).pipe(
      Layer.provide(devtools),
      Layer.provide(session),
      Layer.provide(WebRouter.platform(args[1])),
    )
  }
  const runtime = ManagedRuntime.make(mount())
  const context = await Effect.runPromise(runtime.contextEffect.pipe(Effect.onError(() => runtime.disposeEffect)))
  const router = Context.get(context, app.router)
  const drawing = Context.get(context, app.router.Drawing)
  const host = Context.get(context, app.router.FirstScreen)
  const hot = Context.get(context, HotPages)
  // What is asked after the app is disposed rejects with AppDisposed.
  const disposed = MutableRef.make(false)
  /** The blockers the app holds (`block`): let go of when it is disposed. */
  const blocking = Scope.makeUnsafe()
  /** What a command rejects with: interrupted by the app's own closing, it says so. */
  const rejection = (cause: Cause.Cause<unknown>): unknown =>
    Bool.match(MutableRef.get(disposed) && Cause.hasInterruptsOnly(cause), {
      onTrue: () => new AppDisposed(),
      onFalse: () => Cause.squash(cause),
    })
  const command = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
    Bool.match(MutableRef.get(disposed), {
      onTrue: () => Promise.reject(new AppDisposed()),
      onFalse: () =>
        runtime.runPromiseExit(effect).then(
          Exit.match({
            onSuccess: (value): A | Promise<never> => value,
            onFailure: (cause) => Promise.reject(rejection(cause)),
          }),
        ),
    })
  return {
    router,
    navigate: (href, navigateOptions) => command(router.navigate(href, navigateOptions)),
    act: (route, intent, href, fields) => command(router.act(route, intent, href, fields)),
    back: () => command(router.back),
    forward: () => command(router.forward),
    reload: () => command(router.reload),
    block: (blocker) => {
      // Held in a scope of its own, closed by the function given back, or with the app.
      if (MutableRef.get(disposed)) return () => undefined
      const held = Scope.forkUnsafe(blocking)
      Effect.runSync(Scope.provide(router.block(blocker), held))
      return () => void Effect.runFork(Scope.close(held, Exit.void))
    },
    subscribe: drawing.subscribe,
    firstScreen: () => command(host.firstScreen),
    actionState: (source) => ActionState.of(drawing.snapshot(), source),
    onAction: (source, listener) => ActionState.listen(drawing, source, listener),
    snapshot: drawing.snapshot,
    replace: (next) => command(hot.replace(next)),
    dispose: () => {
      MutableRef.set(disposed, true)
      return Effect.runPromise(Scope.close(blocking, Exit.void)).then(() => runtime.dispose())
    },
  }
}
