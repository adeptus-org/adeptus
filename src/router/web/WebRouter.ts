import { Array as Arr, Boolean as Bool, Cause, Clock, Context, Effect, Exit, Layer, ManagedRuntime, Match, MutableRef, Option, Predicate, Queue, Schema, Stream } from "effect"
import * as Navigation from "../navigation/Navigation"
import * as Browser from "../navigation/Browser"
import { BrowserNavigation, NavigationUnsupported } from "../navigation/Browser"
import * as Renderer from "../core/Renderer"
import * as Store from "../core/Store"
import * as Session from "../core/Session"
import { SessionIdentity } from "../core/Session"
import { Router } from "../core/Router"
import type { ActionRunOf, Committed, DocumentLoad, Router as RouterService, RouterState } from "../core/Router"
import { flatten } from "../core/Route"
import type { ActionResultOf, AnyRoute, AsLayout, ErrorOf, IntentOf, MountedRoute } from "../core/Route"
import { InvalidRoutes } from "../core/errors"
import type { NavigationAborted } from "../core/errors"
import type { OriginError } from "../core/Router"
import * as defaults from "./defaults"
import { Dom } from "./Dom"
import { Outlet } from "./Outlet"
import type { OutletOptions } from "./Outlet"
import type { Views as ViewsTable } from "./View"
import * as Page from "./Page"
import { define, tableOf } from "./Definition"
import type { Definition, RoutesOfApp } from "./Definition"
export type { Definition, PagesOf, RoutesOfApp, Screens } from "./Definition"
import * as Transitions from "./Transitions"
import * as WebStore from "./WebStore"
import { unsafeCoerce } from "../core/coerce"
import { LateEntry, ServerPayload } from "../core/ServerPayload"
import type { ReceivedLate } from "../core/ServerPayload"
import { LATE_QUEUE, PAYLOAD_ID } from "./Transport"

/** Each route of a tree at its path, as `RoutesMismatch` says them. */
const placesOf = (mounted: ReadonlyArray<MountedRoute>) => flatten(mounted).map((route) => `${route.id} ${route.path}`)

/** `WebRouter.typed` was asked for an app the router was not built from: another
 * tree, also of the same routes at other paths. Each route is said with its path. */
export class RoutesMismatch extends Schema.TaggedError<RoutesMismatch>()("RoutesMismatch", {
  asked: Schema.Array(Schema.String),
  built: Schema.Array(Schema.String),
}) {
  override get message() {
    return `El router se construyó con otras rutas (${this.built.join(", ")}), no con ${this.asked.join(", ")}.`
  }
}

/** Where the store keeps what it holds besides memory: `session` (the default) is
 * the tab's, `local` is shared by the tabs of the origin, `memory` goes with the page. */
export const Storage = Schema.Literals(["session", "local", "memory"])
export type Storage = typeof Storage.Type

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
export interface PlatformOptions {
  /** The document it draws in, handed to every view (`ViewTools.document`), and the
   * one a selector for `root` and the server's payload are looked up in: the page's
   * by default. Its window is the one whose history and storage are used. */
  readonly document?: Document
  /** What views' addresses are resolved against. Defaults to the history's own
   * address, read as it moves. */
  readonly base?: URL
  /** Where the store keeps what it holds besides memory: `session` by default. */
  readonly storage?: Storage
  /** How the browser's history commits: `auto` by default. */
  readonly navigationMode?: NavigationMode
  /** The history itself, in place of the browser's: `Navigation.layerMemory(url)` for
   * a test. When given, `navigationMode` says nothing. */
  readonly navigation?: Layer.Layer<Navigation.Navigation, NavigationUnsupported, never>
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
export type Platform = Navigation.Navigation | Store.Store | Dom

/** The store each `storage` names: over the storages of the window given, else the page's. */
const storeOf = (storage: Storage, window: Option.Option<Window>): Layer.Layer<Store.Store> =>
  Match.value(storage).pipe(
    Match.when("session", () => Option.match(window, { onNone: () => WebStore.layerSessionStorage, onSome: WebStore.layerSessionStorageOf })),
    Match.when("local", () => Option.match(window, { onNone: () => WebStore.layerLocalStorage, onSome: WebStore.layerLocalStorageOf })),
    Match.when("memory", () => Store.layerMemory),
    Match.exhaustive,
  )

/** A late entry's text, and when it arrived (`performance.now()`). */
const Arrived = Schema.Struct({ text: Schema.String, at: Schema.Number })
type Arrived = typeof Arrived.Type

/** The queue a streamed page's first script made (`lateQueueScript`): the late
 * entries as they arrived, whether the response has ended, and who listens. The
 * script's own object on `window`, which it goes on writing: checked as it is, with
 * `Schema.is`, never decoded into a copy. */
const LateQueue = Schema.Struct({
  items: Schema.mutable(Schema.Array(Arrived)),
  ended: Schema.Boolean,
  listeners: Schema.mutable(Schema.Array(
    Schema.declare((u): u is (arrived: Arrived | null) => void => typeof u === "function"),
  )),
})
const isLateQueue = Schema.is(LateQueue)

/** The queue of the document's own window, if a streamed page left one there. */
const lateQueueIn = (document: Document): Option.Option<typeof LateQueue.Type> =>
  Option.fromNullishOr(document.defaultView).pipe(
    Option.map((window): unknown => Reflect.get(window, LATE_QUEUE)),
    Option.filter(isLateQueue),
  )

/**
 * The late entries of a streamed page: what its queue holds already, then each as it
 * arrives, until the response has ended (or was cut: the document's end says so). One
 * that does not decode is left out. Without a queue, none.
 */
const lateEntriesIn = (document: Document): Stream.Stream<ReceivedLate> => Stream.callback<Arrived>((queue) =>
  Option.match(lateQueueIn(document), {
    onNone: () => Effect.sync(() => Queue.endUnsafe(queue)),
    onSome: (late) =>
      Effect.gen(function*() {
        // The queue's script calls it with each entry as it arrives, and with null at the end.
        const listener = (arrived: Arrived | null) =>
          void Option.match(Option.fromNullishOr(arrived), {
            onNone: () => Queue.endUnsafe(queue),
            onSome: (arrived) => Queue.offerUnsafe(queue, arrived),
          })
        yield* Effect.acquireRelease(
          Effect.sync(() => late.listeners.push(listener)),
          () => Effect.sync(() => late.listeners.splice(late.listeners.indexOf(listener), 1)),
        )
        for (const text of late.items) Queue.offerUnsafe(queue, text)
        // Ended before anyone listened: said now.
        for (const _ of Option.toArray(Option.liftPredicate(late, (queued) => queued.ended))) Queue.endUnsafe(queue)
      }),
  })
).pipe(
  Stream.flatMap(({ text, at }) =>
    Option.match(Schema.decodeUnknownOption(Schema.fromJsonString(LateEntry))(text), {
      onNone: () => Stream.empty,
      onSome: (entry) => Stream.fromEffect(Effect.map(arrivedAt(document, Option.some(at)), (receivedAt) => ({ ...entry, receivedAt: Option.getOrUndefined(receivedAt) }))),
    })
  ),
)

/**
 * When something arrived, by the router's clock, from when it arrived on the page's
 * own monotonic clock (`performance.now()`): the time passed since is the page's
 * alone to measure, so no clock of the server's comes into it. None without one.
 */
const arrivedAt = (document: Document, at: Option.Option<number>): Effect.Effect<Option.Option<number>> =>
  Effect.map(Clock.currentTimeMillis, (now) =>
    Option.flatMap(Option.fromNullishOr(document.defaultView?.performance), (performance) =>
      Option.map(at, (at) => now - Math.max(0, performance.now() - at))))

/** When the document's response began to arrive (`responseStart`, on the page's own
 * clock): what the entries it shipped count their lifetimes from. */
const responseStarted = (document: Document): Option.Option<number> =>
  Option.fromNullishOr(document.defaultView?.performance).pipe(
    Option.flatMap((performance) => Arr.head(performance.getEntriesByType?.("navigation") ?? [])),
    Option.filter(Predicate.hasProperty("responseStart")),
    Option.map((entry) => entry.responseStart),
    Option.filter(Predicate.isNumber),
  )

/** The script a server's render left its payload in, if the app says there was one:
 * `true` is the default id. */
const payloadId: (hydrate: boolean | string | undefined) => Option.Option<string> = Match.type<boolean | string | undefined>().pipe(
  Match.when(true, () => Option.some(PAYLOAD_ID)),
  Match.when(Match.string, (id) => Option.some(id)),
  Match.orElse(() => Option.none()),
)

/** The payload a server's render left in the document, if it decodes and is of this address. */
const payloadIn = (document: Document, address: URL, id: string): Option.Option<ServerPayload> =>
  Option.fromNullishOr(document.getElementById(id)?.textContent).pipe(
    Option.flatMap(Schema.decodeUnknownOption(Schema.fromJsonString(ServerPayload))),
    Option.filter((payload) => payload.href.split("#")[0] === address.pathname + address.search),
  )

/** An async client bundle can run before the parser has finished the payload's text node. */
const initialPayload = (document: Document, address: () => URL, id: string, root: string | HTMLElement) =>
  Effect.callback<Option.Option<ServerPayload>>((resume) => {
    const available = () => payloadIn(document, address(), id)
    const first = available()
    const hasRoot = () => typeof root !== "string" || document.querySelector(root) !== null
    if (document.readyState !== "loading" || (Option.isSome(first) && hasRoot())) {
      resume(Effect.succeed(first))
      return
    }
    const Observer = document.defaultView?.MutationObserver
    const observer = Observer && new Observer(() => {
      const next = available()
      if (Option.isSome(next) && hasRoot()) finish(next)
    })
    const done = () => finish(available())
    const cleanup = () => {
      observer?.disconnect()
      document.removeEventListener("DOMContentLoaded", done)
    }
    const finish = (payload: Option.Option<ServerPayload>) => {
      cleanup()
      resume(Effect.succeed(payload))
    }
    observer?.observe(document, { subtree: true, childList: true, characterData: true })
    document.addEventListener("DOMContentLoaded", done, { once: true })
    return Effect.sync(cleanup)
  })

/** What the router is handed of a server's render: the entries it shipped go in the
 * store before the first screen is decided. Nothing, with no payload. */
const hydration = (document: Document, payload: Option.Option<ServerPayload>) =>
  Option.match(payload, {
    onNone: () => Effect.succeed({}),
    onSome: ({ entries, identity, pending, render }) =>
      Effect.map(arrivedAt(document, responseStarted(document)), (receivedAt) => ({
        hydrate: { identity, entries, render, pending, receivedAt: Option.getOrUndefined(receivedAt), late: lateEntriesIn(document) },
      })),
  })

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
const platformOver = <H>(
  document: Document,
  options: PlatformOptions,
  history: Layer.Layer<Navigation.Navigation | H, NavigationUnsupported>,
): Layer.Layer<Platform | H, NavigationUnsupported> => {
  const window = Option.fromNullishOr(document.defaultView)
  // A store of this platform's own: the defaults are constants, and a graph that
  // builds two platforms (one MemoMap) would otherwise hand both the first's.
  const store = Layer.fresh(storeOf(options.storage ?? "session", window))
  return Layer.mergeAll(domOf(document, Option.fromNullishOr(options.base)), store).pipe(Layer.provideMerge(history))
}

/** The document the platform draws in: the one given, else the page's. */
const documentOf = (options: PlatformOptions): Effect.Effect<Document, NoDocument> =>
  Effect.fromOption(Option.orElse(Option.fromNullishOr(options.document), Dom.page), () => new NoDocument())

/**
 * The default platform of a router on the web: the browser's history (or the one
 * given), a store of its own over the storage asked for, and the document it draws
 * in. History and storage are the document's window's. Provided with
 * `Layer.provideMerge`, what else the app runs (a panel) reads the same store and
 * history as the router; each `platform` builds a store of its own. Over the
 * browser's history it also says how that history commits (`BrowserNavigation`);
 * over a history of the app's own (`navigation`), it cannot.
 */
function platform(options?: PlatformOptions & { readonly navigation?: undefined }): Layer.Layer<Platform | BrowserNavigation, PlatformError>
function platform(options: PlatformOptions): Layer.Layer<Platform, PlatformError>
function platform(options: PlatformOptions = {}): Layer.Layer<Platform | BrowserNavigation, PlatformError> | Layer.Layer<Platform, PlatformError> {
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
 * The router of an app on the web, its routes drawn by its pages: what
 * `WebRouter.layer` builds and `start` hands over. Typed by the routes with
 * `WebRouter.typed(app)` (or the type `WebRouter.Of<typeof app>`).
 */
export class WebRouter extends Context.Service<WebRouter, RouterService<AnyRoute>>()("effect-router/web/WebRouter") {
  /**
   * The default platform of a router on the web: the browser's history (or the one
   * given), a store of its own over the storage asked for, and the document it draws
   * in. History and storage are the document's window's. Provided with
   * `Layer.provideMerge`, what else the app runs (a panel) reads the same store and
   * history as the router; each `platform` builds a store of its own. Over the
   * browser's history it also says how that history commits (`BrowserNavigation`);
   * over a history of the app's own (`navigation`), it cannot.
   */
  static readonly platform = platform

  /** The app: its routes, a page for each, and its own screens (`Definition`). */
  static readonly define = define

  /**
   * The app's router, built and drawn on its platform: a scoped Layer. Built, the
   * outlet is in `root` and the router hears every navigation (the first screen may
   * still be loading). Its scope closed, the outlet is taken out of the document, and
   * every listener and fiber stops. It needs the history (`Navigation`), the store
   * (`Store`) and the document (`Dom`), the app's own or `WebRouter.platform`'s, the
   * services the loaders, resources and actions of the tree ask for, and what making
   * the app's pages asks for. Each mount makes its pages of its own. It fails, typed,
   * when the pages are not one per route, or `root` is not there.
   *
   * ```ts
   * const AppLive = WebRouter.layer(app, { root: "#view" }).pipe(
   *   Layer.provide(ProjectApi.layer),
   *   Layer.provideMerge(WebRouter.platform({ storage: "session" })),
   * )
   * ```
   */
  static readonly layer = <Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute>(
    app: Definition<Routes, Services, Reads, PR, Layouts>,
    options: Options<Routes>,
  ): Layer.Layer<WebRouter, MountError, Platform | SessionIdentity | Services | PR> =>
    Layer.effect(
      WebRouter,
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
        // A server's render: the entries it shipped go in the store before the first screen is decided.
        const router = yield* Router.make({ routes: app.tree, ...(yield* hydration(dom.document, payload)) }).pipe(
          Effect.provideService(Renderer.Renderer, renderer),
        )
        const identity = Option.isSome(payload) ? yield* (yield* SessionIdentity).current : undefined
        const adopt = Option.getOrUndefined(Option.filter(payload, (p) =>
          p.rendered && p.identity === identity))
        yield* Outlet.mount(router, root, views, {
          adopt,
          notFound: app.screens.notFound ?? defaults.notFound,
          errorView: defaults.errorViewOf(app.screens.error),
          loadingView: app.screens.loading ?? defaults.loadingView,
          onScreen: options.onScreen,
          pendingAfter: options.pendingAfter,
        })
        // Held erased by the service; `WebRouter.typed(app)` reads it typed again.
        return unsafeCoerce<RouterService<AnyRoute>>(router)
      }).pipe(Effect.withSpan("WebRouter.build")),
    )

  /** The service, typed by the app it was built from: `yield* WebRouter.typed(app)`. */
  static readonly typed = <Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute>(
    app: Definition<Routes, Services, Reads, PR, Layouts>,
  ): Effect.Effect<RouterService<Routes | AsLayout<Layouts>>, never, WebRouter> =>
    Effect.flatMap(WebRouter, (router: RouterService<AnyRoute>) =>
      // Typed by this app only if it was built from it: its tree, the same routes at the
      // same paths. Any other is a bug of the app's, a defect, also with the same routes
      // under other paths.
      Bool.match(router.tree === app.tree, {
        onFalse: () => Effect.die(new RoutesMismatch({ asked: placesOf(app.tree.mounted), built: placesOf(router.tree.mounted) })),
        // The same tree: read typed by it.
        onTrue: () => Effect.succeed(unsafeCoerce<RouterService<Routes | AsLayout<Layouts>>>(router)),
      }))
}

export declare namespace WebRouter {
  /** The router service of an app: `WebRouter.Of<typeof app>`. */
  export type Of<App> = RouterService<RoutesOfApp<App>>
}

// The same, with Promises -----------------------------------------------------

/** The services of the loaders, for `start`: required when the routes need any. */
type Provide<S> = [S] extends [never] ? { readonly provide?: Layer.Layer<never, unknown, never> }
  : { readonly provide: Layer.Layer<S, unknown, never> }

export type StartOptions<Routes extends AnyRoute, Services = never, PR = never> =
  & Options<Routes>
  & PlatformOptions
  & Provide<Services | PR>
  & {
    /** The session the router follows (`Session.fromRef`, say). None: `Session.anonymous`. */
    readonly session?: Layer.Layer<SessionIdentity, unknown, never>
  }

/** What `navigate` rejects with: the navigation was replaced, or failed at its origin. */
export type NavigateError<Rt extends AnyRoute> = NavigationAborted | OriginError<ErrorOf<Rt>>

/** The router of `start`, with Promises. */
export interface App<Rt extends AnyRoute> {
  /** The Effect service under it, for whoever wants it. */
  readonly router: RouterService<Rt>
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
 * resolves once the
 * outlet is mounted and the router hears navigations. Rejects with a `StartError`
 * (a `NavigationUnsupported` when the browser has no Navigation API: the app draws
 * what it likes in its place).
 *
 * ```ts
 * const running = await start(app, { root: "#view", provide: ProjectApi.layer })
 * await running.navigate(project.href({ id }))
 * ```
 */
export const start = async <Routes extends AnyRoute, Services, Reads, PR = never, Layouts extends AnyRoute = never>(
  app: Definition<Routes, Services, Reads, PR, Layouts>,
  options: StartOptions<Routes, Services, PR>,
): Promise<App<Routes | AsLayout<Layouts>>> => {
  // `Provide` made it required when the routes or the pages need services; Layer.empty when they need none.
  const services = unsafeCoerce<Layer.Layer<Services | PR, unknown, never>>(options.provide ?? Layer.empty)
  // The app's runtime: what it is asked runs in it, and disposing it interrupts what
  // is under way. A start that fails lets go of whatever it built.
  const runtime = ManagedRuntime.make(
    WebRouter.layer(app, options).pipe(
      Layer.provide(services),
      Layer.provide(options.session ?? Session.anonymous),
      Layer.provide(WebRouter.platform(options)),
    ),
  )
  const context = await Effect.runPromise(runtime.contextEffect.pipe(Effect.onError(() => runtime.disposeEffect)))
  // Built from these routes: read typed by them.
  const router = unsafeCoerce<RouterService<Routes | AsLayout<Layouts>>>(Context.get(context, WebRouter))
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
    actionState: (source) => router.actionOf(router.snapshot(), source),
    onAction: router.onAction,
    snapshot: router.snapshot,
    dispose: () => {
      MutableRef.set(disposed, true)
      return runtime.dispose()
    },
  }
}
