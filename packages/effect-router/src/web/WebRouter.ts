import type { ViewRenderer } from "../dom/DomView"
import * as TemplateRenderer from "../renderer/template"
import { Clock, Context, Effect, Layer, Match, Option, Schema } from "effect"
import * as Navigation from "../core/Navigation"
import * as Browser from "../navigation/browser/Browser"
import { BrowserNavigation, NavigationUnsupported } from "../navigation/browser/BrowserMode"
import * as Renderer from "../core/Renderer"
import { none as CacheNone } from "../core/cache/Cache"
import type { Cache } from "../core/cache/CachePort"
import type { Loads } from "../core/loads/Loads"
import * as Store from "../core/store/Store"
import { SessionIdentity } from "../core/Session"
import type { ServerPayload } from "../core/ServerPayload"
import { Router } from "../core/router/Router"
import type { AnyRoute } from "../core/route/Route"
import { InvalidRoutes, NavigationAborted } from "../core/errors"
import { RouterInspector } from "../core/inspector/Inspector"
import { RouterJournal } from "../core/journal/Journal"
import * as PastScreen from "./PastScreen"
import * as defaults from "../dom/defaults"
import { Dom } from "../dom/Dom"
import { pageDocument } from "./PageDocument"
import { Outlet } from "../dom/outlet/Outlet"
import type { OutletOptions } from "../dom/outlet/Outlet"
import type { Views as ViewsTable } from "../dom/DomView"
import * as Page from "../screen/page/Page"
import { define, tableOf } from "../dom/Definition"
import type { Definition } from "../dom/Definition"
export type { Definition, RoutesOfApp } from "../dom/Definition"
export type { PagesOf } from "../dom/Definition"
export type { Screens } from "../dom/defaults"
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
    return `No element matches ${this.selector}: there is nowhere to draw the router.`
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
    return "There is no document to draw in: give the router one (`document`)."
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
  Effect.fromOption(Option.orElse(Option.fromNullishOr(options.document), pageDocument), () => new NoDocument())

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
      const clientJournal = yield* RouterJournal
      if (clientJournal.enabled && Option.isSome(payload)) {
        const shipped = payload.value
        for (const event of shipped.journal ?? []) {
          clientJournal.record({ ...event, origin: "server" })
        }
      }
      // A server's render: the entries it shipped go in the store before the first screen is decided.
      const router = yield* Router.make({ routes: app.tree, ...(yield* hydration(dom.document, payload, identity)) }).pipe(
        Effect.provideService(Renderer.Renderer, renderer),
      )
      // The server's HTML is adopted only if it drew the screen, for this session.
      const adopt = yield* Option.match(Option.filter(payload, (shipped) => shipped.rendered), {
        onNone: () => Effect.succeedNone,
        onSome: (shipped) => Effect.map(session.current, (current) => Option.filter(Option.some(shipped), (one) => one.identity === current)),
      })
      if (clientJournal.enabled && options.hydrate !== undefined) {
        const currentUrl = navigation.currentUrl()
        const href = currentUrl.pathname + currentUrl.search
        const at = yield* Clock.currentTimeMillis
        if (Option.isNone(payload)) {
          clientJournal.record({ _tag: "HydrationDecided", seq: 0, at, render: "", href, adopted: false, reason: "no-payload", entries: 0, pending: 0, origin: "client" })
        } else {
          const shipped = payload.value
          const adopted = Option.isSome(adopt)
          const reason = adopted ? "adopted" : !shipped.rendered ? "not-rendered" : "session-mismatch"
          clientJournal.record({
            _tag: "HydrationDecided",
            seq: 0,
            at,
            render: shipped.render,
            href: shipped.href,
            adopted,
            reason,
            entries: shipped.entries.length,
            pending: shipped.pending.length,
            origin: "client",
          })
        }
      }
      yield* Outlet.mount(router, root, views, {
        adopt: Option.getOrUndefined(adopt),
        ...defaults.fallbacksOf(app.screens),
        onScreen: options.onScreen,
        pendingAfter: options.pendingAfter,
        // The table was made above, of the app's tree: it cannot be of another.
      }).pipe(Effect.orDie)
      // A tool that shows past screens (devtools' time travel) gets them drawn by the same
      // views, from the state as it was, in an inert copy of the root: a router frozen
      // there, which moves nowhere and loads nothing.
      const inspector = yield* RouterInspector
      const drawingContext = yield* Effect.context<Dom | ViewRenderer>()
      yield* Effect.when(inspector.attachPainter({
        paint: (seq) =>
          Effect.gen(function*() {
            const state = Option.getOrElse(router.stateAt(seq), router.snapshot)
            const copy = yield* PastScreen.beside(root)
            yield* Outlet.mount({
              tree: router.tree,
              store: router.store,
              link: router.link,
              snapshot: () => state,
              subscribe: () => () => undefined,
              reload: Effect.void,
              retryResource: () => Effect.void,
              // A past screen moves nowhere.
              back: Effect.void,
              forward: Effect.void,
              urlAt: () => Option.none(),
              // A past screen is drawn with the services of its levels while the router
              // still holds them: one whose level has gone is drawn with none.
              servicesOf: router.servicesOf,
              services: router.services,
              navigate: (href) => Effect.fail(new NavigationAborted({ href })),
            }, copy, views, defaults.fallbacksOf(app.screens)).pipe(Effect.orDie, Effect.provideContext(drawingContext))
          }),
      }), Effect.succeed(inspector.enabled))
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
