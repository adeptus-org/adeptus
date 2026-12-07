import { Array as Arr, Boolean as Bool, Cause, Clock, Context, Effect, Exit, Layer, ManagedRuntime, Match, MutableRef, Option, Predicate, Queue, Schema, Stream } from "effect"
import * as Navigation from "../navigation/Navigation"
import * as Browser from "../navigation/Browser"
import { NavigationUnsupported } from "../navigation/Browser"
import * as Renderer from "../core/Renderer"
import * as Store from "../core/Store"
import { Router } from "../core/Router"
import type { ActionRunOf, Committed, DocumentLoad, Router as RouterService, RouterState } from "../core/Router"
import { flatten } from "../core/Route"
import type { ActionResultOf, AnyRoute, ErrorOf, IntentOf, RoutesOf, ServicesOf } from "../core/Route"
import { InvalidRoutes } from "../core/errors"
import type { NavigationAborted } from "../core/errors"
import type { OriginError } from "../core/Router"
import * as defaults from "./defaults"
import { Dom } from "./Dom"
import { Outlet } from "./Outlet"
import type { OutletOptions } from "./Outlet"
import type { ErrorViewProps, View, Views as ViewsTable } from "./View"
import * as Page from "./Page"
import * as Transitions from "./Transitions"
import * as WebStore from "./WebStore"
import { unsafeCoerce } from "../core/coerce"
import { LateEntry, ServerPayload } from "../core/ServerPayload"
import type { ReceivedLate } from "../core/ServerPayload"
import { LATE_QUEUE, PAYLOAD_ID } from "./Transport"

/** `WebRouter.typed` was asked for routes the router was not built with. */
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

/** What `WebRouter.layerWithPlatform` reads: the routes, their pages and where they
 * are drawn. The platform (history, store, document) is the app's, from its graph. */
export interface MountOptions<Routes extends ReadonlyArray<AnyRoute>, Pages extends ReadonlyArray<Page.Any>>
  extends Partial<Omit<OutletOptions, "errorView">>, Transitions.TransitionOptions
{
  /** For a route with no `error` view of its own, and for a view whose module did
   * not load: typed by the errors of every route of the tree. */
  readonly errorView?: View<ErrorViewProps<ErrorOf<TreeOf<Routes>>>>
  /** The routes, as `routes.ts` exports them: the layouts carry their children. */
  readonly routes: Routes
  /** One page for each route of the tree, layouts and their children included. */
  readonly pages: Pages & Page.Coverage<Routes[number], Pages[number]>
  /** Where the screens are drawn: the element, or a selector for it in the `Dom`'s document. */
  readonly root: string | HTMLElement
  /** The page was rendered by a server (`ServerRouter.handler`): its payload is read
   * from the script with this id (`true`: the default, `router-state`), the entries
   * of the queries it shipped put in the store as answers of the network, and the first screen
   * drawn at once from them, in place of the server's HTML, without the network. A
   * payload that is missing, does not decode, or is of another address is ignored. */
  readonly hydrate?: boolean | string
  /** How screens are drawn, in place of the View Transitions alone: given the views
   * table the outlet reads (one per mount, with the state of its lazy imports) and
   * the transitions made over it, the renderer the router calls. One that only
   * changes how a screen moves keeps `prepare: views.prepare`. */
  readonly renderer?: (views: ViewsTable<TreeOf<Routes>>, transitions: Renderer.RendererShape) => Renderer.RendererShape
}

/** `WebRouter.layer`'s options: the mount's, and the platform it builds by default. */
export interface Options<Routes extends ReadonlyArray<AnyRoute>, Pages extends ReadonlyArray<Page.Any>>
  extends MountOptions<Routes, Pages>
{
  /** The document it draws in, handed to every view (`ViewTools.document`), and the
   * one a selector for `root` and the server's payload are looked up in. Defaults to
   * the document of `root` when that is an element, and to the page's otherwise. Its
   * window is the one whose history and storage the router uses. */
  readonly document?: Document
  /** What views' addresses are resolved against. Defaults to the history's own
   * address, read as it moves. */
  readonly base?: URL
  readonly storage?: Storage
  readonly navigationMode?: NavigationMode
  /** The history itself, in place of the one `navigationMode` asks for:
   * `Navigation.layerMemory(url)` for a test, or `Navigation.layerBrowser(mode)` built
   * by the app, which then reads how it commits (`BrowserNavigation`) from the same
   * Layer. When given, `navigationMode` says nothing. A history that needs services
   * of its own goes through `WebRouter.layerWithPlatform`. */
  readonly navigation?: Layer.Layer<Navigation.Navigation, NavigationUnsupported, never>
}

/** Every route of the tree under the ones given. */
export type TreeOf<Routes extends ReadonlyArray<AnyRoute>> = RoutesOf<Routes[number]>

/** What the app provides for its routes: their services (a query's Layer among them),
 * but what each branch's guards give it. */
export type AppServices<Routes extends ReadonlyArray<AnyRoute>> = ServicesOf<Routes[number]>

/** What building the router can fail with, before any screen is drawn. */
export const StartError = Schema.Union([NavigationUnsupported, Page.InvalidPages, InvalidRoutes, RootNotFound])
export type StartError = typeof StartError.Type

/** What mounting the router on a platform the app gives can fail with. */
export const MountError = Schema.Union([Page.InvalidPages, InvalidRoutes, RootNotFound])
export type MountError = typeof MountError.Type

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

/** The document of the element the screens are drawn in: a selector names none. */
const ownerOf = (root: string | HTMLElement): Option.Option<Document> =>
  Option.liftPredicate(root, (given): given is HTMLElement => !Predicate.isString(given)).pipe(
    Option.flatMapNullishOr((element) => element.ownerDocument),
  )

/**
 * The document the app draws in, and what its addresses are resolved against, as the
 * `Dom` the outlet and the transitions ask for. Decided here, once: the document
 * given, else the root's own, else the page's; the base given, else the history's own
 * address. With no document at all (a server, by mistake) there is nowhere to draw.
 */
const domOf = (options: {
  readonly root: string | HTMLElement
  readonly document?: Document | undefined
  readonly base?: URL | undefined
}): Layer.Layer<Dom, RootNotFound, Navigation.Navigation> =>
  Layer.effect(
    Dom,
    Effect.gen(function*() {
      const navigation = yield* Navigation.Navigation
      const document = yield* Effect.fromOption(
        Option.firstSomeOf([Option.fromNullishOr(options.document), ownerOf(options.root), Dom.page()]),
        () => new RootNotFound({ selector: String(options.root) }),
      )
      const base = Option.match(Option.fromNullishOr(options.base), {
        onNone: () => navigation.currentUrl,
        onSome: (given) => () => given,
      })
      return { document, base }
    }),
  )

/** The browser's own history, as each mode asks for it: `auto` forces neither. */
const preferred: { readonly [M in NavigationMode]: Browser.CommitMode | undefined } = {
  auto: undefined,
  native: "native",
  emulated: "emulated",
}

/**
 * The router of an app on the web, its routes drawn by its pages: what
 * `WebRouter.layer` builds and `start` hands over. Typed by the routes with
 * `WebRouter.typed(routes)` (or the type `WebRouter.Of<typeof routes>`).
 */
export class WebRouter extends Context.Service<WebRouter, RouterService<AnyRoute>>()("effect-router/web/WebRouter") {
  /**
   * The router, built and drawn: a scoped Layer. Built, the outlet is in `root` and
   * the router hears every navigation (the first screen may still be loading). Its
   * scope closed, the outlet is taken out of the document, and every listener and
   * fiber stops. It needs the services the loaders, resources and actions of the
   * tree ask for, and fails, typed, when the browser has no Navigation API, the
   * pages are not one per route, or `root` is not there.
   *
   * ```ts
   * const AppLive = WebRouter.layer({ routes, pages, root: "#view" }).pipe(Layer.provide(ProjectApi.layer))
   * ```
   */
  static readonly layer = <const Routes extends ReadonlyArray<AnyRoute>, const Pages extends ReadonlyArray<Page.Any>>(
    options: Options<Routes, Pages>,
  ): Layer.Layer<WebRouter, StartError, AppServices<Routes>> => {
    // The window of the document it draws in, when the app names one: its history
    // and its storages are the router's. Else the page's own.
    const window = Option.firstSomeOf([Option.fromNullishOr(options.document), ownerOf(options.root)]).pipe(
      Option.flatMapNullishOr((document) => document.defaultView),
    )
    const history = options.navigation ?? Browser.layerBrowser(preferred[options.navigationMode ?? "auto"], Option.getOrUndefined(window))
    // A store of this router's own: the defaults are constants, and a graph that
    // mounts two routers (one MemoMap) would otherwise hand both the first's.
    const platform = Layer.mergeAll(history, Layer.fresh(storeOf(options.storage ?? "session", window)))
    // The outlet and the transitions draw in the same document: one `Dom` for both,
    // over the same history the router hears.
    return WebRouter.layerWithPlatform(options).pipe(Layer.provide(Layer.provideMerge(domOf(options), platform)))
  }

  /**
   * The router, built and drawn on the platform the app's graph gives: its history
   * (`Navigation`), its store (`Store`) and its document (`Dom`). `WebRouter.layer`
   * is this over the defaults. A panel that invalidates queries reads the router's
   * own store when the app gives both the same one, with `Layer.provideMerge`; a
   * second router gets another; a store over the app's own `KeyValueStore` is
   * `Store.layer` over it.
   *
   * ```ts
   * const platform = Layer.mergeAll(
   *   Store.layer.pipe(Layer.provide(appKeyValueStore)),
   *   Navigation.layerBrowser(),
   *   Dom.layer({ document, base: () => new URL(document.baseURI) }),
   * )
   * const AppLive = WebRouter.layerWithPlatform({ routes, pages, root: "#view" }).pipe(
   *   Layer.provide(routeServices),
   *   Layer.provideMerge(platform),
   * )
   * ```
   */
  static readonly layerWithPlatform = <const Routes extends ReadonlyArray<AnyRoute>, const Pages extends ReadonlyArray<Page.Any>>(
    options: MountOptions<Routes, Pages>,
  ): Layer.Layer<WebRouter, MountError, Platform | AppServices<Routes>> =>
    Layer.effect(
      WebRouter,
      Effect.gen(function*() {
        const dom = yield* Dom
        const navigation = yield* Navigation.Navigation
        // One table for the mount: the outlet and the renderer read the same lazy imports.
        const views = yield* Page.table<Routes[number]>(options.routes, options.pages)
        const root = yield* rootIn(dom.document, options.root)
        const transitions = yield* Transitions.make(views, { focus: options.focus })
        const renderer = Option.match(Option.fromNullishOr(options.renderer), {
          onNone: () => transitions,
          onSome: (decorate) => decorate(views, transitions),
        })
        // A server's render: the entries it shipped go in the store before the first screen is decided.
        const payload = Option.flatMap(payloadId(options.hydrate), (id) => payloadIn(dom.document, navigation.currentUrl(), id))
        const router = yield* Router.make({ routes: options.routes, ...(yield* hydration(dom.document, payload)) }).pipe(
          Effect.provideService(Renderer.Renderer, renderer),
        )
        yield* Outlet.mount(router, root, views, {
          notFound: options.notFound ?? defaults.notFound,
          errorView: defaults.errorViewOf(options.errorView),
          loadingView: options.loadingView ?? defaults.loadingView,
          onScreen: options.onScreen,
          pendingAfter: options.pendingAfter,
        })
        // Held erased by the service; `WebRouter.typed(routes)` reads it typed again.
        return unsafeCoerce<RouterService<AnyRoute>>(router)
      }).pipe(Effect.withSpan("WebRouter.build")),
    )

  /** The service, typed by the routes it was built with: `yield* WebRouter.typed(routes)`. */
  static readonly typed = <const Routes extends ReadonlyArray<AnyRoute>>(
    routes: Routes,
  ): Effect.Effect<RouterService<TreeOf<Routes>>, never, WebRouter> =>
    Effect.flatMap(WebRouter, (router: RouterService<AnyRoute>) => {
      // Typed by these routes only if it was built with them: the same route objects,
      // the whole tree. Any other tree is a bug of the app's, a defect.
      const built = new Set(router.routes)
      const asked = flatten(routes)
      const same = asked.length === built.size && new Set(asked).size === built.size && asked.every((route) => built.has(route))
      return Bool.match(same, {
        onFalse: () =>
          Effect.die(new RoutesMismatch({ asked: asked.map((route) => route.id), built: router.routes.map((route) => route.id) })),
        // The same routes: read typed by them.
        onTrue: () => Effect.succeed(unsafeCoerce<RouterService<TreeOf<Routes>>>(router)),
      })
    })
}

export declare namespace WebRouter {
  /** The router service of these routes: `WebRouter.Of<typeof routes>`. */
  export type Of<Routes extends ReadonlyArray<AnyRoute>> = RouterService<TreeOf<Routes>>
}

// The same, with Promises -----------------------------------------------------

/** The services of the loaders, for `start`: required when the routes need any. */
type Provide<S> = [S] extends [never] ? { readonly provide?: Layer.Layer<never, unknown, never> }
  : { readonly provide: Layer.Layer<S, unknown, never> }

export type StartOptions<Routes extends ReadonlyArray<AnyRoute>, Pages extends ReadonlyArray<Page.Any>> =
  & Options<Routes, Pages>
  & Provide<AppServices<Routes>>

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
 * layer in a scope of its own, with `provide`'s services, and resolves once the
 * outlet is mounted and the router hears navigations. Rejects with a `StartError`
 * (a `NavigationUnsupported` when the browser has no Navigation API: the app draws
 * what it likes in its place).
 *
 * ```ts
 * const app = await start({ routes, pages, root: "#view", provide: ProjectApi.layer })
 * await app.navigate(project.href({ id }))
 * ```
 */
export const start = async <const Routes extends ReadonlyArray<AnyRoute>, const Pages extends ReadonlyArray<Page.Any>>(
  options: StartOptions<Routes, Pages>,
): Promise<App<TreeOf<Routes>>> => {
  // `Provide` made it required when the routes need services; Layer.empty when they need none.
  const services = unsafeCoerce<Layer.Layer<AppServices<Routes>, unknown, never>>(options.provide ?? Layer.empty)
  // The app's runtime: what it is asked runs in it, and disposing it interrupts what
  // is under way. A start that fails lets go of whatever it built.
  const runtime = ManagedRuntime.make(WebRouter.layer<Routes, Pages>(options).pipe(Layer.provide(services)))
  const context = await Effect.runPromise(runtime.contextEffect.pipe(Effect.onError(() => runtime.disposeEffect)))
  // Built from these routes: read typed by them.
  const router = unsafeCoerce<RouterService<TreeOf<Routes>>>(Context.get(context, WebRouter))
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
