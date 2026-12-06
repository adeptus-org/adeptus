import { Cause, Context, Effect, Exit, FiberSet, Layer, Option, Queue, Schema, Scope, Stream } from "effect"
import * as Navigation from "../navigation/Navigation"
import { NavigationUnsupported } from "../navigation/Navigation"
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
import { Outlet } from "./Outlet"
import type { OutletOptions } from "./Outlet"
import type { ErrorViewProps, View } from "./View"
import * as Page from "./Page"
import * as Transitions from "./Transitions"
import { unsafeCoerce } from "../core/coerce"
import { LATE_QUEUE, LateEntry, PAYLOAD_ID, ServerPayload } from "../core/ServerPayload"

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

export interface Options<Routes extends ReadonlyArray<AnyRoute>, Pages extends ReadonlyArray<Page.Any>>
  extends Partial<Omit<OutletOptions, "errorView">>, Transitions.TransitionOptions
{
  /** For a route with no `error` view of its own, and for a view whose module did
   * not load: typed by the errors of every route of the tree. */
  readonly errorView?: View<ErrorViewProps<ErrorOf<TreeOf<Routes>>>>
  /** The routes, as `routes.ts` exports them: the layouts carry their children. */
  readonly routes: Routes
  /** One page for each route of the tree, layouts and their children included. */
  readonly pages: Pages & Page.Coverage<Routes[number], Pages[number]>
  /** Where the screens are drawn: the element, or a selector for it. */
  readonly root: string | HTMLElement
  readonly storage?: Storage
  readonly navigationMode?: NavigationMode
  /** The history itself, in place of the browser's: `Navigation.layerMemory(url)` for
   * a test. When given, `navigationMode` says nothing. */
  readonly navigation?: Layer.Layer<Navigation.Navigation, never, never>
  /** The page was rendered by a server (`ServerRouter.handler`): its payload is read
   * from the script with this id (`true`: the default, `router-state`), the entries
   * of the queries it shipped put in the store as answers of the network, and the first screen
   * drawn at once from them, in place of the server's HTML, without the network. A
   * payload that is missing, does not decode, or is of another address is ignored. */
  readonly hydrate?: boolean | string
}

/** Every route of the tree under the ones given. */
export type TreeOf<Routes extends ReadonlyArray<AnyRoute>> = RoutesOf<Routes[number]>

/** What the app provides for its routes: their services (a query's Layer among them),
 * but what each branch's guards give it. */
export type AppServices<Routes extends ReadonlyArray<AnyRoute>> = ServicesOf<Routes[number]>

/** What building the router can fail with, before any screen is drawn. */
export const StartError = Schema.Union([NavigationUnsupported, Page.InvalidPages, InvalidRoutes, RootNotFound])
export type StartError = typeof StartError.Type

const storages: Record<Storage, Layer.Layer<Store.Store>> = {
  session: Store.layerSessionStorage,
  local: Store.layerLocalStorage,
  memory: Store.layerMemory,
}

/** The queue a streamed page's first script made (`lateQueueScript`): the late
 * entries' text as they arrived, whether the response has ended, and who listens. The
 * script's own object on `window`, which it goes on writing: checked as it is, with
 * `Schema.is`, never decoded into a copy. */
const LateQueue = Schema.Struct({
  items: Schema.mutable(Schema.Array(Schema.String)),
  ended: Schema.Boolean,
  listeners: Schema.mutable(Schema.Array(
    Schema.declare((u): u is (text: string | null) => void => typeof u === "function"),
  )),
})
const isLateQueue = Schema.is(LateQueue)

/**
 * The late entries of a streamed page: what its queue holds already, then each as it
 * arrives, until the response has ended (or was cut: the document's end says so). One
 * that does not decode is left out. Without a queue, none.
 */
const lateEntries: Stream.Stream<LateEntry> = Stream.callback<string>((queue) =>
  Effect.gen(function*() {
    const late: unknown = typeof window === "undefined" ? undefined : Reflect.get(window, LATE_QUEUE)
    if (!isLateQueue(late)) return Queue.endUnsafe(queue)
    const listener = (text: string | null) => void (text === null ? Queue.endUnsafe(queue) : Queue.offerUnsafe(queue, text))
    yield* Effect.acquireRelease(
      Effect.sync(() => late.listeners.push(listener)),
      () => Effect.sync(() => late.listeners.splice(late.listeners.indexOf(listener), 1)),
    )
    for (const text of late.items) Queue.offerUnsafe(queue, text)
    if (late.ended) Queue.endUnsafe(queue)
  })
).pipe(
  Stream.flatMap((text) =>
    Option.match(Schema.decodeUnknownOption(Schema.fromJsonString(LateEntry))(text), {
      onNone: () => Stream.empty,
      onSome: (entry) => Stream.make(entry),
    })
  ),
)

/** The payload a server's render left in the page, if it decodes and is of this address. */
const payloadIn = (id: string): Option.Option<ServerPayload> => {
  const text = typeof document === "undefined" ? null : document.getElementById(id)?.textContent ?? null
  if (text === null) return Option.none()
  return Schema.decodeUnknownOption(Schema.fromJsonString(ServerPayload))(text).pipe(
    Option.filter((payload) => payload.href.split("#")[0] === location.pathname + location.search),
  )
}

const rootOf = (root: string | HTMLElement): Effect.Effect<HTMLElement, RootNotFound> =>
  Effect.suspend(() => {
    if (typeof root !== "string") return Effect.succeed(root)
    const found = typeof document === "undefined" ? null : document.querySelector<HTMLElement>(root)
    return found ? Effect.succeed(found) : Effect.fail(new RootNotFound({ selector: root }))
  })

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
    const mode = options.navigationMode ?? "auto"
    const history = options.navigation ?? Navigation.layerBrowser(mode === "auto" ? undefined : mode)
    return Layer.effect(
      WebRouter,
      Effect.gen(function*() {
        const views = yield* Page.table(options.routes, options.pages)
        const root = yield* rootOf(options.root)
        const renderer = yield* Transitions.make(views, options.focus ? { focus: options.focus } : {})
        // A server's render: the entries it shipped go in the store before the first screen is decided.
        const payload = options.hydrate ? payloadIn(options.hydrate === true ? PAYLOAD_ID : options.hydrate) : Option.none()
        const router = yield* Router.make({
          routes: options.routes,
          ...(Option.isSome(payload)
            ? {
              hydrate: {
                identity: payload.value.identity,
                entries: payload.value.entries,
                render: payload.value.render,
                pending: payload.value.pending,
                late: lateEntries,
              },
            }
            : {}),
        }).pipe(
          Effect.provideService(Renderer.Renderer, renderer),
        )
        yield* Outlet.mount(router, root, views, {
          notFound: options.notFound ?? defaults.notFound,
          // The outlet draws it for any route of the tree, whose errors it was typed by.
          // Typed by the errors of the tree's routes, the only ones the outlet draws it for.
          errorView: unsafeCoerce<OutletOptions["errorView"]>(options.errorView ?? defaults.errorView),
          loadingView: options.loadingView ?? defaults.loadingView,
          ...(options.onScreen ? { onScreen: options.onScreen } : {}),
          ...(options.pendingAfter !== undefined ? { pendingAfter: options.pendingAfter } : {}),
        })
        // Held erased by the service; `WebRouter.typed(routes)` reads it typed again.
        return unsafeCoerce<RouterService<AnyRoute>>(router)
      }).pipe(Effect.withSpan("WebRouter.build")),
    ).pipe(Layer.provide(Layer.mergeAll(history, storages[options.storage ?? "session"])))
  }

  /** The service, typed by the routes it was built with: `yield* WebRouter.typed(routes)`. */
  static readonly typed = <const Routes extends ReadonlyArray<AnyRoute>>(
    routes: Routes,
  ): Effect.Effect<RouterService<TreeOf<Routes>>, never, WebRouter> =>
    Effect.flatMap(WebRouter, (router: RouterService<AnyRoute>) => {
      // Typed by these routes only if it was built with them: the same route objects,
      // the whole tree. Any other tree is a bug of the app's, a defect.
      const built = new Set(router.routes)
      const asked = flatten(routes)
      if (asked.length !== built.size || new Set(asked).size !== built.size || asked.some((route) => !built.has(route))) {
        return Effect.die(new RoutesMismatch({ asked: asked.map((route) => route.id), built: router.routes.map((route) => route.id) }))
      }
      // The same routes: read typed by them.
      return Effect.succeed(unsafeCoerce<RouterService<TreeOf<Routes>>>(router))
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
  readonly mode: RouterService<Rt>["mode"]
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

/** Runs an effect as a Promise that rejects with its error itself, not a wrapper. */
const promise = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  Effect.runPromiseExit(effect).then((exit) => Exit.isSuccess(exit) ? exit.value : Promise.reject(Cause.squash(exit.cause)))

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
  const scope = Effect.runSync(Scope.make())
  const context = await promise(
    Layer.buildWithScope(WebRouter.layer<Routes, Pages>(options).pipe(Layer.provide(services)), scope).pipe(
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    ),
  )
  // Built from these routes: read typed by them.
  const router = unsafeCoerce<RouterService<TreeOf<Routes>>>(Context.get(context, WebRouter))
  // What the app is asked runs in the app's scope: disposing it interrupts what is
  // under way, and what is asked after rejects with AppDisposed.
  const fork = Effect.runSync(FiberSet.makeRuntime<never>().pipe(Effect.provideService(Scope.Scope, scope)))
  let disposed = false
  const command = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
    new Promise<A>((resolve, reject) => {
      if (disposed) return reject(new AppDisposed())
      const fiber = fork(effect)
      fiber.addObserver((exit) => {
        if (Exit.isSuccess(exit)) resolve(exit.value)
        else reject(disposed && Cause.hasInterruptsOnly(exit.cause) ? new AppDisposed() : Cause.squash(exit.cause))
      })
    })
  return {
    router,
    mode: router.mode,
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
      disposed = true
      return promise(Scope.close(scope, Exit.void))
    },
  }
}
