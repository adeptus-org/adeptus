import * as ActionState from "../core/ActionState"
import type { ViewRenderer } from "../renderer/ViewRenderer"
import * as TemplateRenderer from "../renderer/template"
import { Boolean as Bool, Cause, Context, Effect, Exit, Layer, ManagedRuntime, Match, MutableRef, Option, Schema } from "effect"
import * as Navigation from "../navigation/Navigation"
import * as Browser from "../navigation/Browser"
import { BrowserNavigation, NavigationUnsupported } from "../navigation/BrowserMode"
import * as Renderer from "../core/Renderer"
import { none as CacheNone } from "../core/Cache"
import type { Cache } from "../core/CachePort"
import type { Loads } from "../core/Loads"
import * as Store from "../core/Store"
import * as Session from "../core/Session"
import { SessionIdentity } from "../core/Session"
import type { ServerPayload } from "../core/ServerPayload"
import { Router } from "../core/Router"
import type { Router as RouterService } from "../core/Router"
import type { ActionRunOf, Committed, DocumentLoad, RouterState } from "../core/router/State"
import type { ActionResultOf, AnyRoute, AsLayout, ErrorOf, IntentOf, RouteTree } from "../core/Route"
import { InvalidRoutes } from "../core/errors"
import type { NavigationAborted } from "../core/errors"
import type { OriginError } from "../core/router/State"
import * as defaults from "./defaults"
import { Dom } from "./Dom"
import { Outlet } from "./Outlet"
import type { OutletOptions } from "./Outlet"
import type { Views as ViewsTable } from "./ViewRegistry"
import * as Page from "./Page"
import { define, tableOf } from "./Definition"
import type { Definition } from "./Definition"
export type { Definition, PagesOf, RoutesOfApp, Screens } from "./Definition"
import * as Transitions from "./Transitions"
import { hydration, initialPayload, payloadId } from "./DocumentHydration"

/** How a navigation is held until its data is ready: the browser's own precommit
 * where it has one (`auto`, the default), or one of the two forced. */
export const NavigationMode = Schema.Literals(["auto", "native", "emulated"])
export type NavigationMode = typeof NavigationMode.Type

/** The element given as `root` is not in the document. */
export class RootNotFound extends Schema.TaggedError<RootNotFound>()("RootNotFound", {
  selector: Schema.String,
}) {
  override get message() {
    return `Ningún elemento coincide con ${this.selector}: no hay dónde dibujar el router.`
  }
}

/** What `WebRouter.layer` reads besides the app: where it is drawn, and how. The
 * platform (history, store, document) is the app's, from its graph: its own, or
 * `WebRouter.platform`'s defaults. */
export interface Options<Routes extends AnyRoute>
  extends Pick<OutletOptions, "onScreen" | "pendingAfter">, Transitions.TransitionOptions
{
  /** Where the screens are drawn: the element, or a selector for it in the `Dom`'s document. */
  readonly root: string | HTMLElement
  /** Adopt the server's query results and offer matching DOM nodes to the view renderer for the initial
   * screen. Pass `true` for the `router-state` script or supply its id. While the
   * document is parsing, mounting starts as soon as the outlet and complete payload
   * arrive. If the document ends without a valid payload for this address, the
   * router starts from its own store. */
  readonly hydrate?: boolean | string
  /** Controls screen preparation and the transition that commits each navigation.
   * Keep `prepare: views.prepare` to load lazy views. The outlet mounts views
   * using the `ViewRenderer` supplied to the application's Layer. */
  readonly renderer?: (views: ViewsTable<Routes>, transitions: Renderer.RendererShape) => Renderer.RendererShape
}

/** `WebRouter.platform`'s options: the defaults of a router on the web, each replaceable. */
export interface PlatformOptions<CacheError = never, CacheNeeds = Loads> {
  /** The document it draws in, handed to every view (`ViewTools.document`), and the
   * one a selector for `root` and the server's payload are looked up in: the page's
   * by default. Its window is the one whose history is used. */
  readonly document?: Document
  /** What views' addresses are resolved against. Defaults to the history's own
   * address, read as it moves. */
  readonly base?: URL
  /** The router's cache: one that keeps nothing by default. Built anew for each
   * platform, over the loads in flight the platform adds (`Loads`, which a cache may
   * need). To keep what is read, one of `effect-router/cache` (`Cache.memory`,
   * `Cache.sessionStorage`, ...). What it fails with and what else it needs are the
   * platform's. */
  readonly cache?: Layer.Layer<Cache, CacheError, CacheNeeds>
  /** How the browser's history commits: `auto` by default. */
  readonly navigationMode?: NavigationMode
  /** The history itself, in place of the browser's: `Navigation.layerMemory(url)` for
   * a test. When given, `navigationMode` says nothing. */
  readonly navigation?: Layer.Layer<Navigation.Navigation, NavigationUnsupported, never>
  /** What draws the views: the router's templates by default
   * (`effect-router/renderer/template`'s `layer`), or another library's. */
  readonly views?: Layer.Layer<ViewRenderer>
}

/** There is no document to draw in: none given, and the page has none (a server). */
export class NoDocument extends Schema.TaggedError<NoDocument>()("NoDocument", {}) {
  override get message() {
    return "No hay documento donde dibujar: dale uno al router (`document`)."
  }
}

/** What mounting the router on its platform can fail with. */
export const MountError = Schema.Union([Page.InvalidPages, InvalidRoutes, RootNotFound])
export type MountError = typeof MountError.Type

/** What building the default platform can fail with. */
export const PlatformError = Schema.Union([NavigationUnsupported, NoDocument])
export type PlatformError = typeof PlatformError.Type

/** What `start` can fail with, before any screen is drawn: the mount's and the platform's. */
export const StartError = Schema.Union([NavigationUnsupported, NoDocument, Page.InvalidPages, InvalidRoutes, RootNotFound])
export type StartError = typeof StartError.Type

/** What the open mount asks the app's graph for besides the routes' services. */
export type Platform = Navigation.Navigation | Cache | Loads | Dom | ViewRenderer

/** Where the screens are drawn: the element given, or the one its selector finds in the document. */
const rootIn = (document: Document, root: string | HTMLElement): Effect.Effect<HTMLElement, RootNotFound> =>
  Match.value(root).pipe(
    Match.when(Match.string, (selector) =>
      Effect.mapError(Effect.fromNullishOr(document.querySelector<HTMLElement>(selector)), () => new RootNotFound({ selector }))),
    Match.orElse((element) => Effect.succeed(element)),
  )

/**
 * The document the app draws in, and what its addresses are resolved against, as the
 * `Dom` the outlet and the transitions ask for: the document given, else the page's;
 * the base given, else the history's own address.
 */
const domOf = (document: Document, base: Option.Option<URL>): Layer.Layer<Dom, never, Navigation.Navigation> =>
  Layer.effect(
    Dom,
    Effect.map(Navigation.Navigation, (navigation) => ({
      document,
      base: Option.match(base, { onNone: () => navigation.currentUrl, onSome: (given) => () => given }),
    })),
  )

/** The browser's own history, as each mode asks for it: `auto` forces neither. */
const preferred: { readonly [M in NavigationMode]: Browser.CommitMode | undefined } = {
  auto: undefined,
  native: "native",
  emulated: "emulated",
}

/** The platform over a history: the document, a store of its own, and the history,
 * with whatever else the history's Layer says (how the browser's commits). */
const platformOver = <H, CE, CR>(
  document: Document,
  options: PlatformOptions<CE, CR>,
  history: Layer.Layer<Navigation.Navigation | H, NavigationUnsupported>,
): Layer.Layer<Platform | H, NavigationUnsupported | CE, Exclude<CR, Loads>> => {
  // A cache of this platform's own: the defaults are constants, and a graph that
  // builds two platforms (one MemoMap) would otherwise hand both the first's.
  const store = Layer.fresh(Store.ports(options.cache ?? CacheNone))
  return Layer.mergeAll(domOf(document, Option.fromNullishOr(options.base)), store, options.views ?? TemplateRenderer.layer).pipe(Layer.provideMerge(history))
}

/** The document the platform draws in: the one given, else the page's. */
const documentOf = (options: Pick<PlatformOptions, "document">): Effect.Effect<Document, NoDocument> =>
  Effect.fromOption(Option.orElse(Option.fromNullishOr(options.document), Dom.page), () => new NoDocument())

/**
 * The default platform of a router on the web: the browser's history (or the one
 * given), a cache of its own (the one given, else one that keeps nothing), and the
 * document it draws in. Its history is the document's window's. Provided with
 * `Layer.provideMerge`, what else the app runs (a panel) reads the same cache and
 * history as the router; each `platform` builds a cache of its own. Over the
 * browser's history it also says how that history commits (`BrowserNavigation`);
 * over a history of the app's own (`navigation`), it cannot.
 */
function platform<CE = never, CR = never>(
  options?: PlatformOptions<CE, CR> & { readonly navigation?: undefined },
): Layer.Layer<Platform | BrowserNavigation, PlatformError | CE, Exclude<CR, Loads>>
function platform<CE = never, CR = never>(options: PlatformOptions<CE, CR>): Layer.Layer<Platform, PlatformError | CE, Exclude<CR, Loads>>
function platform<CE, CR>(
  options: PlatformOptions<CE, CR> = {},
): Layer.Layer<Platform | BrowserNavigation, PlatformError | CE, Exclude<CR, Loads>> | Layer.Layer<Platform, PlatformError | CE, Exclude<CR, Loads>> {
  return Option.match(Option.fromNullishOr(options.navigation), {
    onNone: () =>
      Layer.unwrap(Effect.map(documentOf(options), (document) =>
        platformOver(
          document,
          options,
          Browser.layerBrowser(preferred[options.navigationMode ?? "auto"], Option.getOrUndefined(Option.fromNullishOr(document.defaultView))),
        ))),
    onSome: (navigation) => Layer.unwrap(Effect.map(documentOf(options), (document) => platformOver(document, options, navigation))),
  })
}

/**
 * The app's router, built and drawn on its platform: a scoped Layer of its router's
 * own service, which whoever needs it asks for (`yield* Shop`). Built, the outlet is
 * in `root` and the router hears every navigation (the first screen may still be
 * loading). Its scope closed, the outlet is taken out of the document, and every
 * listener and fiber stops. It needs the history (`Navigation`), the store (`Store`)
 * and the document (`Dom`), the app's own or `WebRouter.platform`'s, the session it
 * follows (`SessionIdentity`), the services the loaders, resources and actions of the
 * tree ask for, and what making the app's pages asks for. Each mount makes its pages
 * of its own. It fails, typed, when the pages are not one per route, or `root` is
 * not there.
 *
 * ```ts
 * const AppLive = WebRouter.layer(app, { root: "#view" }).pipe(
 *   Layer.provide(ProjectApi.layer),
 *   Layer.provideMerge(WebRouter.platform({ cache: Cache.sessionStorage })),
 * )
 * ```
 */
const layer = <Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: Options<Routes>,
): Layer.Layer<Self, MountError, Platform | SessionIdentity | Services | PR> =>
  Layer.effect(
    app.router,
    Effect.gen(function*() {
      const dom = yield* Dom
      const navigation = yield* Navigation.Navigation
      // One table for the mount: the outlet and the renderer read the same lazy imports.
      const views = yield* tableOf(app.tree, yield* app.pages)
      const payload = yield* Option.match(payloadId(options.hydrate), {
        onNone: () => Effect.succeed(Option.none<ServerPayload>()),
        onSome: id => initialPayload(dom.document, navigation.currentUrl, id, options.root),
      })
      const root = yield* rootIn(dom.document, options.root)
      const transitions = yield* Transitions.make(views, { focus: options.focus })
      const renderer = Option.match(Option.fromNullishOr(options.renderer), {
        onNone: () => transitions,
        onSome: (decorate) => decorate(views, transitions),
      })
      // The session the router starts in: a server's render is taken only for its own.
      const session = yield* SessionIdentity
      const identity = yield* session.current
      // A server's render: the entries it shipped go in the store before the first screen is decided.
      const router = yield* Router.make({ routes: app.tree, ...(yield* hydration(dom.document, payload, identity)) }).pipe(
        Effect.provideService(Renderer.Renderer, renderer),
      )
      // The server's HTML is adopted only if it drew the screen, for this session.
      const adopt = yield* Option.match(Option.filter(payload, (shipped) => shipped.rendered), {
        onNone: () => Effect.succeedNone,
        onSome: (shipped) => Effect.map(session.current, (identity) => Option.filter(Option.some(shipped), (one) => one.identity === identity)),
      })
      yield* Outlet.mount(router, root, views, {
        adopt: Option.getOrUndefined(adopt),
        ...defaults.fallbacksOf(app.screens),
        onScreen: options.onScreen,
        pendingAfter: options.pendingAfter,
        // The table was made above, of the app's tree: it cannot be of another.
      }).pipe(Effect.orDie)
      return router
    }).pipe(Effect.withSpan("WebRouter.build")),
  )

/**
 * The web: the app (`define`: its router, a page for each route, its screens), its
 * router drawn on a platform (`layer`), and the default platform (`platform`).
 */
export const WebRouter = {
  /**
   * The default platform of a router on the web: the browser's history (or the one
   * given), a cache of its own (the one given, else one that keeps nothing), and the
   * document it draws in. Its history is the document's window's. Provided with
   * `Layer.provideMerge`, what else the app runs (a panel) reads the same cache and
   * history as the router; each `platform` builds a cache of its own. Over the
   * browser's history it also says how that history commits (`BrowserNavigation`);
   * over a history of the app's own (`navigation`), it cannot.
   */
  platform,
  /** The app: its router, a page for each route, and its own screens (`Definition`). */
  define,
  layer,
}

export declare namespace WebRouter {
  /** The router service of an app: `WebRouter.Of<typeof app>`. */
  export type Of<App> = App extends { readonly router: infer Key } ? Context.Service.Shape<Key> : never
}

// The same, with Promises -----------------------------------------------------

/** The services of the loaders, for `start`: required when the routes need any. */
type Provide<S> = [S] extends [never] ? { readonly provide?: Layer.Layer<never, unknown, never> }
  : { readonly provide: Layer.Layer<S, unknown, never> }

type StartPlatform<Routes extends AnyRoute, CE, CR> =
  & Options<Routes>
  & PlatformOptions<CE, CR>
  & {
    /** The session the router follows (`Session.fromRef`, say). None: `Session.anonymous`. */
    readonly session?: Layer.Layer<SessionIdentity, unknown, never>
  }

export type StartOptions<Routes extends AnyRoute, Services = never, PR = never, CE = never, CR = Loads> =
  StartPlatform<Routes, CE, CR> & Provide<Services | PR | Exclude<CR, Loads>>

/** What `navigate` rejects with: the navigation was replaced, or failed at its origin. */
export type NavigateError<Rt extends AnyRoute> = NavigationAborted | OriginError<ErrorOf<Rt>>

/** The router of `start`, with Promises. */
export interface App<Rt extends AnyRoute, Tree extends RouteTree<Rt> = RouteTree<Rt>> {
  /** The Effect service under it, for whoever wants it. */
  readonly router: RouterService<Rt, Tree>
  /** Resolves once the screen is committed (or the address is left to the browser);
   * rejects with a `NavigateError`. */
  readonly navigate: (
    href: string,
    options?: { readonly key?: string; readonly history?: "push" | "replace" },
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
  readonly subscribe: (listener: (state: RouterState<Rt>) => void) => () => void
  /** The latest action sent by an element (a button, or a form), now: typed by the
   * actions of the routes. */
  readonly actionState: (source: Element) => ActionRunOf<Rt> | null
  /** Calls `listener` now and whenever the latest action sent by an element changes. */
  readonly onAction: (source: Element, listener: (run: ActionRunOf<Rt> | null) => void) => () => void
  readonly snapshot: () => RouterState<Rt>
  /** Closes its scope: the outlet is unmounted, and its listeners and fibers stop. */
  readonly dispose: () => Promise<void>
}

/** The app was disposed: its router is gone, and what was asked of it is not done. */
export class AppDisposed extends Schema.TaggedError<AppDisposed>()("AppDisposed", {}) {
  override get message() {
    return "La app ya se cerró: su router no atiende más."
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
 * ```ts
 * const running = await start(app, { root: "#view", provide: ProjectApi.layer })
 * await running.navigate(project.href({ id }))
 * ```
 */
export function start<Routes extends AnyRoute, Services, Reads, PR = never, Layouts extends AnyRoute = never, Self = unknown, CE = never, CR = Loads>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: StartOptions<Routes, Services, PR, CE, CR>,
): Promise<App<Routes | AsLayout<Layouts>, RouteTree<Routes, Services, Reads, Layouts>>>
export async function start<Routes extends AnyRoute, Services, Reads, PR = never, Layouts extends AnyRoute = never, Self = unknown, CE = never, CR = Loads>(
  ...args:
    | [Definition<Routes, never, Reads, never, Layouts, Self>, StartPlatform<Routes, CE, Loads> & { readonly provide?: undefined }]
    | [Definition<Routes, Services, Reads, PR, Layouts, Self>, StartPlatform<Routes, CE, CR> & { readonly provide: Layer.Layer<Services | PR | Exclude<CR, Loads>, unknown> }]
): Promise<App<Routes | AsLayout<Layouts>, RouteTree<Routes, Services, Reads, Layouts>>> {
  const [app, options] = args
  // An app started without a provider must have no outstanding requirements.
  type Supplied = Extract<typeof args, [unknown, { readonly provide: Layer.Layer<Services | PR | Exclude<CR, Loads>, unknown> }]>
  const supplied = (entry: typeof args): entry is Supplied => entry[1].provide !== undefined
  const mount = () => {
    const session = options.session ?? Session.anonymous
    if (supplied(args)) {
      return Layer.flatMap(args[1].provide, (context) => {
        const services = Layer.succeedContext(context)
        return WebRouter.layer(args[0], args[1]).pipe(
          Layer.provide(services),
          Layer.provide(session),
          Layer.provide(WebRouter.platform(args[1]).pipe(Layer.provide(services))),
        )
      })
    }
    return WebRouter.layer(args[0], args[1]).pipe(Layer.provide(session), Layer.provide(WebRouter.platform(args[1])))
  }
  const runtime = ManagedRuntime.make(mount())
  const context = await Effect.runPromise(runtime.contextEffect.pipe(Effect.onError(() => runtime.disposeEffect)))
  const router = Context.get(context, app.router)
  // What is asked after the app is disposed rejects with AppDisposed.
  const disposed = MutableRef.make(false)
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
          Exit.match({ onSuccess: (value): A | Promise<never> => value, onFailure: (cause) => Promise.reject(rejection(cause)) }),
        ),
    })
  return {
    router,
    navigate: (href, navigateOptions) => command(router.navigate(href, navigateOptions)),
    act: (route, intent, href, fields) => command(router.act(route, intent, href, fields)),
    back: () => command(router.back),
    forward: () => command(router.forward),
    reload: () => command(router.reload),
    subscribe: router.subscribe,
    actionState: (source) => ActionState.of(router.snapshot(), source),
    onAction: (source, listener) => ActionState.listen(router, source, listener),
    snapshot: router.snapshot,
    dispose: () => {
      MutableRef.set(disposed, true)
      return runtime.dispose()
    },
  }
}
