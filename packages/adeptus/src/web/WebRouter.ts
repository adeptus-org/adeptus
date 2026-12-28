import type { ViewRenderer } from "../dom/DomView"
import * as TemplateRenderer from "../renderer/template"
import { Clock, Context, Effect, Layer, Match, Option, Predicate, Ref, Schema, Semaphore, Stream } from "effect"
import * as Navigation from "../core/Navigation"
import * as Browser from "../navigation/browser/Browser"
import { BrowserNavigation, NavigationUnsupported } from "../navigation/browser/BrowserMode"
import * as Renderer from "../core/Renderer"
import { memory } from "../cache"
import type { Cache } from "../core/cache/CachePort"
import type { Loads } from "../core/loads/Loads"
import * as Store from "../core/store/Store"
import { SessionIdentity } from "../core/Session"
import type { ServerPayload } from "../core/ServerPayload"
import { facesOf, Router, type Faces } from "../core/router/Router"
import type { AnyRoute } from "../core/route/Route"
import { InvalidRoutes } from "../core/errors"
import { synchronously } from "../core/effect/synchronous"
import { defectsOf } from "./DevDefects"
import type { RouterState } from "../core/router/screen/State"
import { RouterInspector } from "../core/inspector/Inspector"
import * as RouterTiming from "../core/inspector/RouterTiming"
import { recordShipped, RouterJournal } from "../core/journal/Journal"
import { operationOf, resumeStartup } from "../core/journal/OperationEnvelope"
import * as PastScreen from "./PastScreen"
import * as defaults from "../dom/defaults"
import { Dom } from "../dom/Dom"
import { pageDocument } from "./PageDocument"
import { Outlet } from "../dom/outlet/Outlet"
import type { OutletOptions } from "../dom/outlet/Outlet"
import type { Views as ViewsTable } from "../dom/DomView"
import * as Page from "../screen/page/Page"
import { define, tableOf } from "../dom/Definition"
import { swappable } from "../screen/view/ViewRegistry"
import { MountedTree, standIn } from "../core/route/Mount"
import { layoutsOf } from "../core/router/screen/State"
import type { ScreenData } from "../core/router/screen/State"
import type { Target } from "../core/Renderer"
import { contractOf, HotPages } from "./HotPages"
import type { Replaced } from "./HotPages"
import type { Definition } from "../dom/Definition"
export type { Definition, RoutesOfApp } from "../dom/Definition"
export type { PagesOf } from "../dom/Definition"
export type { Screens } from "../dom/defaults"
import * as Transitions from "./Transitions"
import * as Prefetch from "./Prefetch"
import { hydration, initialPayload, payloadId } from "./DocumentHydration"

/** How a navigation is held until its data is ready: the browser's own precommit
 * where it has one (`auto`, the default), or one of the two forced.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const NavigationMode = /*#__PURE__*/ Schema.Literals(["auto", "native", "emulated"])
export type NavigationMode = typeof NavigationMode.Type

/** The element given as `root` is not in the document.
 *
 * @since 0.1.0
 * @category Errors
 */
export class RootNotFound
  extends /*#__PURE__*/ Schema.TaggedError<RootNotFound>()("RootNotFound", {
    selector: Schema.String,
  })
{
  override get message() {
    return `No element matches ${this.selector}: there is nowhere to draw the router.`
  }
}

/** What `WebRouter.layer` reads besides the app: where it is drawn, and how. The
 * platform (history, store, document) is the app's, from its graph: its own, or
 * `WebRouter.platform`'s defaults.
 *
 * @since 0.1.0
 * @category Hosting
 */
export interface Options<Routes extends AnyRoute>
  extends Pick<OutletOptions, "onScreen" | "pendingAfter">, Transitions.TransitionOptions {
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
  /** When the destinations of the links drawn are warmed before they are followed
   * (`router.preload`), for a link that does not say (`data-router-prefetch`): `intent`
   * (the pointer resting on it, or the focus), `viewport` (once on screen), or `none`,
   * the default. */
  readonly prefetch?: Prefetch.PrefetchMode
}

/** `WebRouter.platform`'s options: the defaults of a router on the web, each replaceable.
 *
 * @since 0.1.0
 * @category Hosting
 */
export interface PlatformOptions<CacheError = never, CacheNeeds = Loads> {
  /** The document it draws in, handed to every view (`ViewTools.document`), and the
   * one a selector for `root` and the server's payload are looked up in: the page's
   * by default. Its window is the one whose history is used. */
  readonly document?: Document
  /** What views' addresses are resolved against. Defaults to the history's own
   * address, read as it moves. */
  readonly base?: URL
  /** Each platform gets its own in-memory cache, scoped to the current session.
   * Pass `Cache.none` from `@adeptus/core/cache` to disable value retention,
   * or provide a different cache Layer. The platform supplies `Loads` and
   * inherits the Layer's errors and remaining requirements. */
  readonly cache?: Layer.Layer<Cache, CacheError, CacheNeeds>
  /** How the browser's history commits: `auto` by default. */
  readonly navigationMode?: NavigationMode
  /** The history itself, in place of the browser's: `Navigation.layerMemory(url)` for
   * a test. When given, `navigationMode` says nothing. */
  readonly navigation?: Layer.Layer<Navigation.Navigation, NavigationUnsupported, never>
  /** What draws the views: the router's templates by default
   * (`@adeptus/core/renderer/template`'s `layer`), or another library's. */
  readonly views?: Layer.Layer<ViewRenderer>
}

/** There is no document to draw in: none given, and the page has none (a server).
 *
 * @since 0.1.0
 * @category Errors
 */
export class NoDocument extends /*#__PURE__*/ Schema.TaggedError<NoDocument>()("NoDocument", {}) {
  override get message() {
    return "There is no document to draw in: give the router one (`document`)."
  }
}

/** What mounting the router on its platform can fail with.
 *
 * @since 0.1.0
 * @category Errors
 */
export const MountError = /*#__PURE__*/ Schema.Union([Page.InvalidPages, InvalidRoutes, RootNotFound])
export type MountError = typeof MountError.Type

/** What building the default platform can fail with.
 *
 * @since 0.1.0
 * @category Errors
 */
export const PlatformError = /*#__PURE__*/ Schema.Union([NavigationUnsupported, NoDocument])
export type PlatformError = typeof PlatformError.Type

/** What `start` can fail with, before any screen is drawn: the mount's and the platform's.
 *
 * @since 0.1.0
 * @category Errors
 */
export const StartError = /*#__PURE__*/ Schema.Union([
  NavigationUnsupported,
  NoDocument,
  Page.InvalidPages,
  InvalidRoutes,
  RootNotFound,
])
export type StartError = typeof StartError.Type

/** What the open mount asks the app's graph for besides the routes' services.
 *
 * @since 0.1.0
 * @category Hosting
 */
export type Platform = Navigation.Navigation | Cache | Loads | Dom | ViewRenderer

/** Where the screens are drawn: the element given, or the one its selector finds in the document. */
const rootIn = (document: Document, root: string | HTMLElement): Effect.Effect<HTMLElement, RootNotFound> =>
  Match.value(root).pipe(
    Match.when(Match.string, (selector) =>
      Effect.mapError(
        Effect.fromNullishOr(document.querySelector<HTMLElement>(selector)),
        () => new RootNotFound({ selector }),
      ),
    ),
    Match.orElse((element) => Effect.succeed(element)),
  )

/** The history's address, read where the document asks for it synchronously (a view
 * resolving a link, the parser's callbacks): the browser's history reads it at once, and
 * one that cannot is read as the document's own address. */
const addressOf = (navigation: Navigation.NavigationShape, document: Document) => (): URL =>
  synchronously(navigation.currentUrl, () => new URL(document.baseURI))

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
      base: Option.match(base, { onNone: () => addressOf(navigation, document), onSome: (given) => () => given }),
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
  const cache: Layer.Layer<Cache, CE, CR | Loads> = options.cache ?? memory
  const store = Layer.fresh(Store.ports(cache))
  return Layer.mergeAll(
    domOf(document, Option.fromNullishOr(options.base)),
    store,
    options.views ?? TemplateRenderer.layer,
  ).pipe(Layer.provideMerge(history))
}

/** The document the platform draws in: the one given, else the page's. */
const documentOf = (options: Pick<PlatformOptions, "document">): Effect.Effect<Document, NoDocument> =>
  Effect.fromOption(Option.orElse(Option.fromNullishOr(options.document), pageDocument), () => new NoDocument())

/**
 * The default platform of a router on the web: the browser's history (or the one
 * given), a cache of its own (in memory by default), and the
 * document it draws in. Its history is the document's window's. Provided with
 * `Layer.provideMerge`, what else the app runs (a panel) reads the same cache and
 * history as the router; each `platform` builds a cache of its own. Over the
 * browser's history it also says how that history commits (`BrowserNavigation`);
 * over a history of the app's own (`navigation`), it cannot.
 */
function platform<CE = never, CR = never>(
  options?: PlatformOptions<CE, CR> & { readonly navigation?: undefined },
): Layer.Layer<Platform | BrowserNavigation, PlatformError | CE, Exclude<CR, Loads>>
function platform<CE = never, CR = never>(
  options: PlatformOptions<CE, CR>,
): Layer.Layer<Platform, PlatformError | CE, Exclude<CR, Loads>>
function platform<CE, CR>(
  options: PlatformOptions<CE, CR> = {},
):
  | Layer.Layer<Platform | BrowserNavigation, PlatformError | CE, Exclude<CR, Loads>>
  | Layer.Layer<Platform, PlatformError | CE, Exclude<CR, Loads>> {
  return Option.match(Option.fromNullishOr(options.navigation), {
    onNone: () =>
      Layer.unwrap(
        Effect.map(documentOf(options), (document) =>
          platformOver(
            document,
            options,
            Browser.layerBrowser(
              preferred[options.navigationMode ?? "auto"],
              Option.getOrUndefined(Option.fromNullishOr(document.defaultView)),
            ),
          ),
        ),
      ),
    onSome: (navigation) =>
      Layer.unwrap(Effect.map(documentOf(options), (document) => platformOver(document, options, navigation))),
  })
}

/** What the screen on display draws: its routes, and the state its page is in. */
const targetOf = (screen: ScreenData): Target => ({
  routeIds: [
    ...layoutsOf(screen).map((layout) => layout.routeId),
    ...(screen.routeId === null ? [] : [screen.routeId]),
  ],
  state: Match.valueTags(screen, {
    Ready: () => "ready" as const,
    Loading: () => "loading" as const,
    Failed: () => "error" as const,
    Invalid: () => "error" as const,
    NotFound: () => "ready" as const,
  }),
})

/** A loader that died is a bug: the browser's log says which route and why, with the
 * whole cause, once for each. The screen only says that the page failed. */
const reportDefects = (router: { readonly changes: Stream.Stream<RouterState<AnyRoute>> }) =>
  router.changes.pipe(
    Stream.flatMap((state) => Stream.fromIterable(defectsOf(state))),
    Stream.changesWith((a, b) => a.defect === b.defect),
    Stream.runForEach(({ defect }) => Effect.logError(`Adeptus could not load route ${defect.routeId}`, defect.cause)),
    Effect.forkScoped,
  )

/**
 * The app's router, built and drawn on its platform: a scoped Layer of its router's
 * own service, which whoever needs it asks for (`yield* Shop`), and of its renderer's
 * and its host's faces (`Shop.Drawing`, `Shop.FirstScreen`). Built, the outlet is
 * in `root` and the router hears every navigation (the first screen may still be
 * loading). Its scope closed, the outlet is taken out of the document, and every
 * listener and fiber stops. It needs the history (`Navigation`), the store (`Store`)
 * and the document (`Dom`), the app's own or `WebRouter.platform`'s, the session it
 * follows (`SessionIdentity`), the services the loaders, resources and actions of the
 * tree ask for, and what making the app's pages asks for. Each mount makes its pages
 * of its own. It fails, typed, when the pages are not one per route, or `root` is
 * not there.
 *
 * @since 0.1.0
 * @category Hosting
 * @example
 * ```ts
 * import { Effect, Layer } from "effect"
 * import { Session } from "@adeptus/core"
 * import * as Cache from "@adeptus/core/cache"
 * import { App, Page, WebRouter } from "@adeptus/core/web"
 *
 * const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Home") })
 * const app = App.define({ pages: [home] })
 *
 * const AppLive = WebRouter.layer(app, { root: "#app" }).pipe(
 *   Layer.provide(Session.anonymous),
 *   Layer.provideMerge(WebRouter.platform({ cache: Cache.sessionStorage })),
 * )
 * Effect.runFork(Layer.launch(AppLive))
 * ```
 */
const layer = <Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: Options<Routes>,
): Layer.Layer<Faces<Self> | HotPages, MountError, Platform | SessionIdentity | Services | PR> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const dom = yield* Dom
      const navigation = yield* Navigation.Navigation
      // One table for the mount: the outlet and the renderer read the same lazy imports,
      // and draw with another load's pages once those replace them (`HotPages`).
      const table = swappable(yield* tableOf(app.tree, yield* app.pages))
      const { views } = table
      const requestedPayload = payloadId(options.hydrate)
      const payload = yield* Option.match(requestedPayload, {
        onNone: () => Effect.succeed(Option.none<ServerPayload>()),
        onSome: (id) => initialPayload(dom.document, addressOf(navigation, dom.document), id, options.root),
      })
      const root = yield* rootIn(dom.document, options.root)
      const transitions = yield* Transitions.make(views, { focus: options.focus }, Option.some(root))
      const renderer = Option.match(Option.fromNullishOr(options.renderer), {
        onNone: () => transitions,
        onSome: (decorate) => decorate(views, transitions),
      })
      // The session the router starts in: a server's render is taken only for its own.
      const session = yield* SessionIdentity
      const identity = yield* session.current
      const clientJournal = yield* RouterJournal
      if (clientJournal.enabled && Option.isSome(payload)) recordShipped(clientJournal, payload.value.journal ?? [])
      // A server's render: the entries it shipped go in the store before the first screen is decided.
      const router = yield* Router.make({
        routes: app.tree,
        ...(yield* hydration(dom.document, payload, identity)),
      }).pipe(Effect.provideService(Renderer.Renderer, renderer))
      // The server's HTML is adopted only if it drew the screen, for this session.
      const timing = yield* RouterTiming.make
      const adopt = yield* Option.match(
        Option.filter(payload, (shipped) => shipped.rendered),
        {
          onNone: () => Effect.succeedNone,
          onSome: (shipped) =>
            timing
              .measure(
                Effect.map(session.current, (current) =>
                  Option.filter(Option.some(shipped), (one) => one.identity === current),
                ),
                "hydration-check",
              )
              .pipe(resumeStartup(router)),
        },
      )
      if (Option.isSome(requestedPayload) && clientJournal.enabled) {
        const at = yield* Clock.currentTimeMillis
        const sample = { _tag: "HydrationDecided", seq: 0, at, origin: "client", ...operationOf(router) } as const
        const currentUrl = yield* navigation.currentUrl
        clientJournal.record(
          Option.match(payload, {
            onNone: () => {
              const href = currentUrl.pathname + currentUrl.search
              return {
                ...sample,
                render: "",
                href,
                adopted: false,
                reason: "no-payload",
                entries: 0,
                pending: 0,
              } as const
            },
            onSome: (shipped) => {
              const adopted = Option.isSome(adopt)
              const reason = Match.value({ adopted, rendered: shipped.rendered }).pipe(
                Match.when({ adopted: true }, () => "adopted" as const),
                Match.when({ rendered: false }, () => "not-rendered" as const),
                Match.orElse(() => "session-mismatch" as const),
              )
              return {
                ...sample,
                render: shipped.render,
                href: shipped.href,
                adopted,
                reason,
                entries: shipped.entries.length,
                pending: shipped.pending.length,
              }
            },
          }),
        )
      }
      const drawn = yield* Outlet.mount(router, root, views, {
        adopt: Option.getOrUndefined(adopt),
        head: Option.getOrUndefined(payload),
        ...defaults.fallbacksOf(app.screens),
        onScreen: options.onScreen,
        pendingAfter: options.pendingAfter,
        // The table was made above, of the app's tree: it cannot be of another.
      }).pipe(Effect.orDie)
      yield* Prefetch.install(root, router.preload, options.prefetch ?? "none")
      yield* reportDefects(router)
      const inspector = yield* RouterInspector
      if (inspector.enabled) {
        // Subscribe after the outlet so the captured DOM belongs to the published state.
        const history = PastScreen.history(root)
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            history.capture(router.snapshot())
            return router.subscribe(history.capture)
          }),
          (stop) =>
            Effect.sync(() => {
              stop()
              history.close()
            }),
        )
        yield* inspector.attachPainter({
          paint: (seq) => history.show(Option.getOrElse(router.stateAt(seq), router.snapshot)),
        })
      }
      // Another load of the app's code (development): its pages replace these when its
      // routes keep the contract of those running, made with the services these were.
      const pagesNeed = yield* Effect.context<PR>()
      const contract = contractOf(app.tree)
      const sameApp = (next: unknown): next is typeof app =>
        Predicate.isTagged(next, "WebRouterDefinition") &&
        Predicate.hasProperty(next, "tree") &&
        next.tree instanceof MountedTree &&
        contractOf(next.tree) === contract
      // Each load asked to replace the pages counts, and only the latest one asked
      // installs its own: an older one whose views came in later draws nothing over it.
      // One installs and draws at a time, so an older drawing ends before a newer starts.
      const asked = yield* Ref.make(0)
      const installing = yield* Semaphore.make(1)
      const replace = (next: unknown): Effect.Effect<Replaced> => {
        if (!sameApp(next)) return Effect.succeed("reload")
        return Effect.gen(function* () {
          const ours = yield* Ref.updateAndGet(asked, (n) => n + 1)
          const replaced = yield* tableOf(app.tree, yield* next.pages)
          // The code of the screen's views is here before any is drawn.
          yield* replaced.prepare(targetOf(router.snapshot().screen))
          return yield* installing.withPermits(1)(
            Effect.gen(function* () {
              if ((yield* Ref.get(asked)) !== ours) return "superseded" as const
              standIn(app.tree, next.tree)
              yield* table.replace(replaced)
              yield* drawn.redraw
              return "redrawn" as const
            }),
          )
        }).pipe(
          Effect.provide(pagesNeed),
          Effect.catchCause((cause) =>
            Effect.as(
              Effect.logWarning("The app's new pages could not be drawn in place: the page loads again.", cause),
              "reload" as const,
            ),
          ),
        )
      }
      return facesOf(app.router, app.router, router).pipe(Context.add(HotPages, { replace }))
    }).pipe(Effect.withSpan("WebRouter.build")),
  )

/**
 * The web: the app (`define`: its router, a page for each route, its screens), its
 * router drawn on a platform (`layer`), and the default platform (`platform`).
 *
 * @since 0.1.0
 * @category Hosting
 */
export const WebRouter = {
  /**
   * The default platform of a router on the web: the browser's history (or the one
   * given), a cache of its own (in memory by default), and the
   * document it draws in. Its history is the document's window's. Provided with
   * `Layer.provideMerge`, what else the app runs (a panel) reads the same cache and
   * history as the router; each `platform` builds a cache of its own. Over the
   * browser's history it also says how that history commits (`BrowserNavigation`);
   * over a history of the app's own (`navigation`), it cannot.
   *
   * @since 0.1.0
   * @category Hosting
   */
  platform,
  /** The app: its router, a page for each route, and its own screens (`Definition`).
   *
   * Each page gives the views of its route by state (`ready`; optionally `loading`,
   * `error` and the `frame` around them). A
   * page missing, one under an id no route has, or a view whose props are not its
   * route's does not compile.
   *
   * @since 0.1.0
   * @category Hosting
   * @example
   * ```ts
   * import { Effect, Schema } from "effect"
   * import { Route, Router } from "@adeptus/core"
   * import { Page, WebRouter } from "@adeptus/core/web"
   *
   * const home = Route.define({ id: "home", load: { success: Schema.String, run: () => Effect.succeed("Home") } })
   * class AppRouter extends Router.Service<AppRouter>()("app/Router", Route.tree([{ path: "/", route: home }])) {}
   *
   * export const app = WebRouter.define({
   *   router: AppRouter,
   *   pages: { home: { views: { ready: Page.template(home, (page, ui) => ui.el("h1", {}, page.data)) } } },
   * })
   * ```
   */
  define,
  layer,
}

export declare namespace WebRouter {
  /** The router service of an app, its `Navigator`: `WebRouter.Of<typeof app>`.
   *
   * @since 0.1.0
   * @category Hosting
   */
  export type Of<App> = App extends { readonly router: infer Key } ? Context.Service.Shape<Key> : never
}
