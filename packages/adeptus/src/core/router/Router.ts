import { Context, Deferred, Effect, Layer, Match as Matching, Option, pipe, Result, Scope, Stream } from "effect"
import { fromPorts } from "../store/Store"
import type { Cache } from "../cache/CachePort"
import type { Loads as InFlight } from "../loads/Loads"
import type { Renderer } from "../Renderer"
import type { CacheRead } from "../store/Store"
import { SessionIdentity } from "../Session"
import type { DataKey, MatchId } from "../Ids"
import { appServices } from "../effect/services"
import * as Wiring from "../effect/Wiring"
import { InvalidHref, type InvalidRoutes, NavigationAborted, ResourceWithoutOwner, RouteNotFound } from "../errors"
import { changesFragment, Navigation, NavigationAttempt, navigateOptions, RouterInfo } from "../Navigation"
import { synchronously } from "../effect/synchronous"
import { CurrentTree, matchChain, rootsOf, selectRoute } from "../route/Route"
import { validateRoutes } from "../route/Nodes"
import { dataKeyOfMatch, redrawFailed } from "../cache/CacheKey"
import { address, viewKeys } from "./reads/Addresses"
import { linkState } from "./screen/LinkStates"
import * as Screens from "./screen/Screens"
import * as ScreenNames from "./screen/ScreenNames"
import * as Matches from "./screen/Matches"
import * as Generations from "./session/Generations"
import * as Operations from "./navigation/Operations"
import * as Owners from "./session/Owners"
import * as MatchHolds from "./session/MatchHolds"
import * as Branches from "./session/Branches"
import * as Providers from "./session/Providers"
import * as Loads from "./reads/Loads"
import * as Shipped from "./firstscreen/Shipped"
import * as ResourceReads from "./resources/ResourceReads"
import * as EntryRetention from "./history/EntryRetention"
import * as Resources from "./resources/Resources"
import * as Refresh from "./resources/Refresh"
import * as Refreshes from "./resources/Refreshes"
import * as ResourceRevalidation from "./resources/ResourceRevalidation"
import * as ResourceSources from "./resources/ResourceSources"
import * as ResourceStart from "./resources/ResourceStart"
import * as Runs from "./actions/Runs"
import * as Following from "./resources/Following"
import * as KeysShown from "./resources/KeysShown"
import * as ExpiredKeys from "./resources/ExpiredKeys"
import * as Actions from "./actions/Actions"
import * as Adopted from "./actions/Adopted"
import * as Optimism from "./actions/Optimism"
import * as PendingChanges from "./actions/PendingChanges"
import * as Availability from "./reads/Availability"
import * as Hydration from "./firstscreen/Hydration"
import * as Navigations from "./navigation/Navigations"
import * as Preloads from "./navigation/Preloads"
import * as FailedRedraws from "./navigation/FailedRedraws"
import * as FirstScreen from "./firstscreen/FirstScreen"
import * as Sessions from "./session/Sessions"
import * as Config from "./Config"
import * as JournalWriter from "../journal/Writer"
import { stampOperation } from "../journal/OperationEnvelope"
import * as Inspection from "../inspector/Inspection"
import * as RouterTiming from "../inspector/RouterTiming"
import type { LevelRead } from "./reads/Shapes"
import { formOf, intentOf } from "../route/Actions"
import type { Committed, DocumentLoad, LoadErrorData, OriginError, RouterState, State } from "./screen/State"

import type { AnyRoute, ErrorOf, AsLayout, RouteTree } from "../route/Route"

export type { LevelRead }
export type {
  Drawing,
  DrawingOf,
  FirstScreenHost,
  Faces,
  FirstScreenOf,
  NavigateHistory,
  Navigator,
  NavigatorOf,
  RouterOf,
  RouterOptions,
} from "./RouterTypes"
import type * as Types from "./RouterTypes"
import type { DrawingOf, Faces, FirstScreenOf, NavigatorOf, RouterOf, RouterOptions } from "./RouterTypes"

/** A router: its three faces, `Navigator` for app code, `Drawing` for a renderer and
 * `FirstScreenHost` for a server.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface Router<Rt extends AnyRoute, Tree extends RouteTree<Rt> = RouteTree<Rt>> extends Types.Router<
  Rt,
  Tree
> {}

type Platform = Navigation | Cache | InFlight | SessionIdentity | Renderer | Scope.Scope

/**
 * Builds a router over `options.routes`, open for as long as the scope: it moves the
 * history of `Navigation`, reads its data through `Cache` and `Loads`, follows the
 * session's `SessionIdentity`, and draws through the `Renderer`. Fails with
 * `InvalidRoutes` when two routes of one branch declare the same intent, or two routes
 * share an id.
 *
 * @example
 * ```ts
 * import { Route, Router, Session } from "@adeptus/core"
 * import { Renderer, Store } from "@adeptus/core/advanced"
 * import { layerMemory } from "@adeptus/core/navigation"
 * import { Effect, Layer } from "effect"
 *
 * const home = Route.define({ load: () => Effect.succeed("Home") })
 * const routes = Route.tree([{ path: "/", route: home }])
 *
 * export const firstHref = Effect.gen(function*() {
 *   const router = yield* Router.make({ routes })
 *   yield* router.firstScreen
 *   return (yield* router.state).screen.href
 * }).pipe(
 *   Effect.scoped,
 *   Effect.provide(Layer.mergeAll(layerMemory("https://app.test/"), Session.anonymous, Store.none, Renderer.headless)),
 * )
 * ```
 *
 * @since 0.1.0
 * @category Navigation
 */
export const make = <Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  options: RouterOptions<Rt, Services, Reads, Layouts>,
): Effect.Effect<RouterOf<Rt, Services, Reads, Layouts>, InvalidRoutes, Platform | Services> =>
  Effect.map(
    makeEngine(
      options.routes,
      Effect.context<Services>(),
      Config.Startup.Client({ hydrate: Option.fromUndefinedOr(options.hydrate) }),
    ),
    ({ router }) => router,
  )

type InitialRouter<R extends Router<AnyRoute>> = Pick<
  R,
  | "firstScreen"
  | "redirected"
  | "store"
  | "snapshot"
  | "tree"
  | "reload"
  | "retryResource"
  | "navigate"
  | "back"
  | "forward"
  | "urlAt"
  | "block"
  | "subscribe"
  | "subscribeRenderer"
  | "link"
  | "servicesOf"
  | "services"
  | typeof dataKeyOfMatch
  | typeof redrawFailed
> &
  Pick<Engine<R>, "readResource">

/** Internal SSR entry point. The request owns the already authorized branch and its Layers. */
export const makeInitial = <Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  tree: RouteTree<Rt, Services, Reads, Layouts>,
  render: Config.ServerRender,
): Effect.Effect<InitialRouter<RouterOf<Rt, Services, Reads, Layouts>>, InvalidRoutes, Platform | Reads> =>
  Effect.map(makeEngine(tree, Effect.context<Reads>(), Config.Startup.Server(render)), ({ router, readResource }) => ({
    readResource,
    firstScreen: router.firstScreen,
    redirected: router.redirected,
    store: router.store,
    snapshot: router.snapshot,
    tree: router.tree,
    reload: router.reload,
    retryResource: router.retryResource,
    navigate: router.navigate,
    back: router.back,
    forward: router.forward,
    urlAt: router.urlAt,
    block: router.block,
    subscribe: router.subscribe,
    subscribeRenderer: router.subscribeRenderer,
    link: router.link,
    [dataKeyOfMatch]: router[dataKeyOfMatch],
    [redrawFailed]: router[redrawFailed],
    servicesOf: router.servicesOf,
    services: router.services,
  }))

interface Engine<R> {
  readonly router: R
  readonly readResource: (
    part: { readonly routeId: string; readonly matchId: MatchId },
    name: string,
    key: DataKey,
  ) => Effect.Effect<CacheRead, LoadErrorData>
}

const makeEngine = /*#__PURE__*/ Effect.fn("Router.make", { captureStackTrace: false })(function* <
  Rt extends AnyRoute,
  Services,
  Reads,
  Layouts extends AnyRoute,
  R,
>(
  tree: RouteTree<Rt, Services, Reads, Layouts>,
  context: Effect.Effect<Context.Context<R>, never, R>,
  start: Config.Startup,
): Effect.fn.Return<Engine<RouterOf<Rt, Services, Reads, Layouts>>, InvalidRoutes, Platform | R> {
  // An intent names one action on a branch: a form says no route, and an action's
  // state is told by address and intent. Refused before anything starts.
  const routes = rootsOf(tree)
  yield* Effect.fromResult(validateRoutes(routes))
  const backend = yield* Navigation
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  const initialUrl = yield* backend.currentUrl
  // One decode per activation: hydration, availability and guards must see the same inputs.
  const server = Option.liftPredicate(start, Config.Startup.$is("Server"))
  // Each match this router makes has an id of its own, the first screen's too.
  const numbering = yield* Matches.make
  const initial = Option.map(
    yield* Option.match(server, {
      onNone: () => matchChain(routes, initialUrl),
      onSome: ({ prepared }) => Effect.succeedSome(prepared),
    }),
    numbering.identify,
  )
  /** Whether an address is the router's: of this origin, and of one of its routes. */
  const claims = (url: URL) => url.origin === initialUrl.origin && Option.isSome(selectRoute(routes, url.pathname))
  // Whose data the store holds: the app's session says, the router follows it.
  const session = yield* SessionIdentity
  // The engine's own services, made in this router's scope, each after what it reads
  // and with no Layer between them: a server makes a router for each request. Every
  // piece reads the same state, and nothing outside the package can provide another.
  // What differs between routers (where it starts, whose session, its config) is
  // given between what reads the screen's state and what that state reads.
  const engine = yield* pipe(
    Wiring.from(Context.empty()),
    Wiring.add(Matches.piece(numbering)),
    Wiring.add(Providers.piece),
    Wiring.add(JournalWriter.piece),
    Wiring.add(Operations.piece),
    Wiring.add(PendingChanges.piece),
    Wiring.add(ResourceReads.piece),
    Wiring.add(Shipped.piece),
    Wiring.add(ScreenNames.piece),
    Wiring.add(Config.piece({ routes, initialUrl, claims, server })),
    Wiring.add(Generations.piece(yield* session.current)),
    Wiring.add(Screens.piece(initialUrl, initial)),
    Wiring.add(EntryRetention.piece),
    Wiring.add(Availability.piece),
    Wiring.add(MatchHolds.piece),
    Wiring.add(Owners.piece),
    Wiring.build,
  )
  const { identity } = Context.get(engine, Generations.Lifetimes)
  yield* Effect.when(store.rotate(identity()), Effect.succeed(identity() !== ""))
  // The app provides the services left unsatisfied by the tree's Layers.
  // Without this fiber's Scope and span: a load, a guard or an action runs with its own.
  // Its tree too: what a guard's redirect to a route finds its address in.
  const services = Context.add(appServices(yield* context), CurrentTree, Option.some<RouteTree>(tree))

  // The generic context stays with this router's branches. Other pieces use them
  // through `BranchAccess` and `KeyReads`, apart from the app's services.
  const branches = yield* Branches.make(services).pipe(Effect.provide(engine))
  // The pieces over the engine and the router's branches, made the same way. A
  // server's render runs no action: what only actions read (`Runs`) is built with them.
  const pieces = yield* pipe(
    Wiring.from(engine),
    Wiring.add(Branches.piece(branches)),
    Wiring.add(Loads.piece),
    Wiring.add(ResourceSources.piece),
    Wiring.add(Refreshes.piece),
    Wiring.add(ResourceStart.piece),
    Wiring.add(Resources.piece),
    Wiring.add(ResourceRevalidation.piece),
    Wiring.add(KeysShown.piece),
    Wiring.add(Refresh.piece),
    Wiring.add(Following.piece),
    Wiring.add(Optimism.piece),
    Wiring.add(ExpiredKeys.piece),
    Navigations.wire,
    Wiring.build,
  )
  const screens = Context.get(pieces, Screens.ScreenState)
  const { subscribeDrawer, now } = screens
  const operations = Context.get(pieces, Operations.NavigationOperations)
  const { liveOwner, shownOwner } = Context.get(pieces, Owners.Owners)
  const loads = Context.get(pieces, Loads.KeyReads)
  const resources = Context.get(pieces, Resources.ScreenResources)
  const navigations = Context.get(pieces, Navigations.RouterNavigations)
  const { preload } = Context.get(pieces, Preloads.Preloads)
  const { firstRedirect } = navigations

  // Actions receive the services of their own branch.
  // A server's initial render runs no actions, so skip building action machinery there.
  const actions = Option.isSome(server)
    ? Option.none()
    : Option.some(
        yield* Layer.build(Runs.layer).pipe(
          Effect.provide(pieces),
          Effect.flatMap((runs) =>
            Effect.map(
              Actions.make({ tree, openAction: branches.openAction }).pipe(Effect.provide(Context.merge(pieces, runs))),
              (made) => ({ ...made, runs }),
            ),
          ),
        ),
      )

  // The first screen of the document is numbered before anything can be heard: a
  // navigation the history hands over while the server's answers are still being
  // decoded (a click) is newer than it, and the first never takes the screen after it.
  const { decide, navigateBackend, navigateFragment } = navigations
  const firstId = navigations.nextNavigation()
  yield* backend.listen({
    acts: (url, formData, _key, source) =>
      Effect.sync(() =>
        Option.match(actions, {
          onNone: () => false,
          onSome: ({ hasAction, submit, runAction_ }) => {
            const claimed = Option.filter(intentOf(formData), (intent) => hasAction(url, intent))
            // Several at once, and none stops a navigation or another action.
            if (Option.isSome(claimed)) runAction_(Effect.ignore(submit(url, claimed.value, formData, source)))
            return Option.isSome(claimed)
          },
        }),
      ),
    claims,
    decide,
    // Whoever waits for it is told: one nobody waits for is told to nobody.
    dropped: (request) => operations.abortAttempt(request.info, address(request.url)),
  })

  const timing = yield* RouterTiming.make
  const links = Context.get(engine, JournalWriter.JournalWriter).operations
  const startup = links.resume(links.startup)
  const hydrate = Option.flatMap(Option.liftPredicate(start, Config.Startup.$is("Client")), (client) => client.hydrate)
  if (Option.isSome(hydrate)) {
    const payload = hydrate.value
    yield* timing
      .measure(Hydration.make(Option.some(payload), initial).pipe(Effect.provide(pieces)), "ssr-seed", firstId)
      .pipe(startup)
    // A form the server did not save, told before the first screen is drawn: its page
    // shows it from the start.
    const told = Option.all({ chain: initial, shipped: Option.fromUndefinedOr(payload.action), running: actions })
    if (Option.isSome(told)) {
      const { chain, shipped, running } = told.value
      yield* Adopted.adopt(chain, initialUrl, shipped, payload.identity).pipe(
        Effect.provide(Context.merge(pieces, running.runs)),
      )
    }
  }
  const firstDrawn = yield* FirstScreen.make(firstId, initial, timing).pipe(Effect.provide(pieces), startup)
  yield* FailedRedraws.make().pipe(Effect.provide(pieces))
  yield* Sessions.make(timing, firstId).pipe(Effect.provide(pieces))

  // Every route of the tree, the one the router's state and errors are typed by, its
  // layouts marked.
  type Tree = Rt | AsLayout<Layouts>
  // Only this engine publishes the state. Its routeId selects the same descriptor
  // whose loader, guard or action supplied the erased fields.
  const typed = <S extends State>(state: S) => state as RouterState<Tree> & Pick<S, "linkFailure">
  /** A navigation `router.navigate` starts and waits for, by the token it sends with it. */
  const asked = (url: URL, history: Types.NavigateHistory, key: Option.Option<string>) =>
    operations
      .awaitOperation(address(url), (token) =>
        Effect.asVoid(
          navigateBackend(url, history, RouterInfo.make({ token: Option.some(token), key, unblocked: true })),
        ),
      )
      .pipe(
        // The publication carried by this attempt, even when another navigation has since drawn.
        Effect.mapError((failure) =>
          failure instanceof NavigationAborted ? failure : typed(failure).linkFailure.error,
        ),
      )

  const inspection = yield* Inspection.make(branches.servicesFor).pipe(Effect.provide(pieces))

  const toUrl = Option.liftThrowable((raw: string, base: URL) => new URL(raw, base))
  /** An address as the history would resolve it: against the entry it is at. */
  const parseUrl = (raw: string) => Effect.map(backend.currentUrl, (base) => toUrl(raw, base))
  /** The address the history is at, for a renderer that asks synchronously what a link
   * shows. A history's reads are synchronous; one that is not is read as the address
   * the router started at. */
  const urlNow = () => synchronously(backend.currentUrl, () => initialUrl)

  const subscribe = subscribeDrawer
  const router = stampOperation<RouterOf<Rt, Services, Reads, Layouts>>(
    {
      tree,
      // The state, read typed by the routes (see `typed`).
      state: Effect.map(screens.state, typed),
      changes: Stream.map(screens.changes, typed),
      snapshot: () => typed(now()),
      // An observer is app code: what it throws is logged, and the commit goes on.
      subscribe: (listener) => subscribe((state) => Result.try(() => listener(typed(state))), false),
      subscribeRenderer: (render) => subscribe((state) => render(typed(state)), true),
      navigate: Effect.fn("Router.navigate")(function* (
        raw: string,
        {
          history = "auto",
          key,
        }: {
          readonly key?: string
          readonly history?: Types.NavigateHistory
        } = {},
      ) {
        const url = yield* Effect.fromOption(yield* parseUrl(raw), () => new InvalidHref({ href: raw }))
        const href = address(url)
        const from = yield* backend.currentUrl
        const fragment = changesFragment(from, url)
        const elsewhere = !claims(url)
        // As the history would enter it: in place of the entry it is at, or after it.
        const kind = history === "replace" || (history === "auto" && url.href === from.href) ? "replace" : "push"
        const blocked =
          !fragment &&
          (yield* backend.blocks(NavigationAttempt.cases.Navigate.make({ url, kind, document: elsewhere })))
        return yield* Matching.value({
          closed: scope.state._tag === "Closed",
          fragment,
          blocked,
          document: elsewhere,
        }).pipe(
          Matching.when(
            { closed: true },
            (): Effect.Effect<Committed | DocumentLoad, NavigationAborted | InvalidHref | OriginError<ErrorOf<Tree>>> =>
              Effect.fail(new NavigationAborted({ href })),
          ),
          Matching.when({ fragment: true }, () => navigateFragment(url, history)),
          Matching.when({ blocked: true }, () => Effect.fail(new NavigationAborted({ href, reason: "blocked" }))),
          // Not the router's: the browser loads it as a document.
          Matching.when({ document: true }, () =>
            Effect.as(backend.navigate(url.href, navigateOptions(history, RouterInfo.make({ unblocked: true }))), {
              _tag: "DocumentLoad",
              href,
            } satisfies DocumentLoad),
          ),
          Matching.orElse(() => asked(url, history, Option.fromUndefinedOr(key))),
        )
      }),
      preload: (raw) => Effect.flatMap(parseUrl(raw), Option.match({ onNone: () => Effect.void, onSome: preload })),
      back: backend.traverse(-1),
      forward: backend.traverse(1),
      urlAt: backend.urlAt,
      reload: backend.reload(RouterInfo.make({})),
      block: backend.block,
      retryResource: resources.retryResource,
      [dataKeyOfMatch]: viewKeys((part) => Option.map(shownOwner(now().screen, part), (owner) => owner.found)),
      [redrawFailed]: screens.redrawFailed,
      servicesOf: (part) =>
        Option.map(shownOwner(now().screen, part), (owner): Context.Context<never> =>
          branches.servicesFor(owner.found),
        ),
      services,
      link: linkState(urlNow),
      submit: Effect.fnUntraced(function* (raw, formData, source = null) {
        const url = yield* Effect.fromOption(yield* parseUrl(raw), () => new RouteNotFound({ href: raw }))
        const intent = yield* Effect.fromOption(intentOf(formData), () => new RouteNotFound({ href: address(url) }))
        const { submit } = yield* Effect.fromOption(actions, () => new RouteNotFound({ href: address(url) }))
        return yield* submit(url, intent, formData, source)
      }),
      act: Effect.fnUntraced(function* (route, intent, raw, fields = {}) {
        // What the action of this route and name gives, and fails with.
        const url = yield* Effect.fromOption(yield* parseUrl(raw), () => new RouteNotFound({ href: raw }))
        const { act } = yield* Effect.fromOption(actions, () => new RouteNotFound({ href: address(url) }))
        return yield* act(url, intent, formOf(intent, fields), route)
      }),
      store,
      firstScreen: Deferred.await(firstDrawn),
      redirected: () => Option.getOrNull(firstRedirect()),
      forScreen: screens.forScreen,
      stateAt: (seq) => Option.map(inspection.stateAt(seq), typed),
    },
    links.startup,
  )
  yield* timing.measure(inspection.attach(router), "inspector-attach", firstId)
  const readResource: Engine<typeof router>["readResource"] = (part, name, key) =>
    liveOwner(part).pipe(
      Option.filter((owner) => owner.found.route.id === part.routeId),
      Option.flatMap((owner) => Option.fromUndefinedOr(owner.resources.get(name))),
      Option.filter((read) => read.key === key && Option.isNone(read.keyError)),
      Option.match({
        onNone: () => Effect.die(new ResourceWithoutOwner({ routeId: part.routeId, name })),
        onSome: (read) =>
          loads.readKey(
            read,
            Option.exists(store.peek(key), (held) => held.stale),
          ),
      }),
    )
  return { router, readResource }
})

/**
 * A router with an identity of its own in the graph: a service class, typed by its
 * tree, that whoever needs it asks for (`yield* Shop`) without its pages, and that
 * gives its `Navigator` alone. What a renderer draws it through (`Shop.Drawing`) and
 * what a host waits on for its first screen (`Shop.FirstScreen`) are keys of their
 * own, provided beside it by the same Layer. Two routers of one graph have two ids,
 * of one tree or of two. `layer` builds it on its own, with nothing drawing it (a
 * test, a process with no document); on the web,
 * `WebRouter.define({ router: Shop, pages })` mounts it with its views.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface ServiceClass<
  Self,
  Id extends string,
  Rt extends AnyRoute,
  Services,
  Reads,
  Layouts extends AnyRoute,
> extends Context.ServiceClass<Self, Id, NavigatorOf<Rt, Services, Reads, Layouts>> {
  /** Its routes, each at its path. */
  readonly tree: RouteTree<Rt, Services, Reads, Layouts>
  /** Its renderer's face (`Drawing`): the state inside a commit, what a link and a
   * resource show, and fibers as long as the screen. Keyed `<id>/Drawing`. */
  readonly Drawing: Context.Service<DrawingOf<Self>, Types.Drawing<Rt | AsLayout<Layouts>>>
  /** Its server's face (`FirstScreenHost`): its first screen, and where it was led
   * instead. Keyed `<id>/FirstScreen`. */
  readonly FirstScreen: Context.Service<FirstScreenOf<Self>, Types.FirstScreenHost>
  /** The router on its own, closed with the Layer's scope: its three faces. */
  readonly layer: Layer.Layer<
    Faces<Self>,
    InvalidRoutes,
    Navigation | Cache | InFlight | SessionIdentity | Renderer | Services
  >
}

/** The keys of a router's faces besides its own class: the two it carries. */
type OtherFaces<Self, Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute> = Pick<
  ServiceClass<Self, string, Rt, Services, Reads, Layouts>,
  "Drawing" | "FirstScreen"
>

/** App code's face of a router, and nothing else of it. */
const appFaceOf = <Rt extends AnyRoute, Tree extends RouteTree<Rt>>(
  router: Types.Router<Rt, Tree>,
): Types.Navigator<Rt, Tree> => ({
  tree: router.tree,
  state: router.state,
  changes: router.changes,
  navigate: router.navigate,
  preload: router.preload,
  back: router.back,
  forward: router.forward,
  urlAt: router.urlAt,
  reload: router.reload,
  block: router.block,
  submit: router.submit,
  act: router.act,
  store: router.store,
})

/** A router's three faces, each under its key: what its Layer, or a host's, provides. */
export const facesOf = <Self, Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  service: Context.Key<Self, NavigatorOf<Rt, Services, Reads, Layouts>>,
  keys: OtherFaces<Self, Rt, Services, Reads, Layouts>,
  router: RouterOf<Rt, Services, Reads, Layouts>,
): Context.Context<Faces<Self>> =>
  Context.make(service, appFaceOf(router)).pipe(
    Context.add(keys.Drawing, router),
    Context.add(keys.FirstScreen, router),
  )

/**
 * Declares a router as a service class of its own, named `id` and typed by its tree:
 * the `ServiceClass` whoever needs the router asks for, with its `tree`, the keys of
 * its renderer's face (`Drawing`) and its server's (`FirstScreen`), and a `layer`
 * that builds it on its own.
 *
 * @example
 * ```ts
 * import { Route, Router } from "@adeptus/core"
 * import { Effect, Schema } from "effect"
 *
 * const catalog = Route.define({ load: () => Effect.succeed(["Atlas", "Calima"]) })
 * const product = Route.define({ params: Schema.Struct({ id: Schema.String }) })
 *
 * export class Shop extends Router.Service<Shop>()("app/Shop", Route.tree([
 *   { path: "/", route: catalog },
 *   { path: "/products/:id", route: product },
 * ])) {}
 * ```
 *
 * @since 0.1.0
 * @category Navigation
 */
export const Service =
  <Self>() =>
  <const Id extends string, Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
    id: Id,
    tree: RouteTree<Rt, Services, Reads, Layouts>,
  ): ServiceClass<Self, Id, Rt, Services, Reads, Layouts> => {
    const Base = Context.Service<Self, NavigatorOf<Rt, Services, Reads, Layouts>>()(id)
    const Drawing = Context.Service<DrawingOf<Self>, Types.Drawing<Rt | AsLayout<Layouts>>>(`${id}/Drawing`)
    const FirstScreen = Context.Service<FirstScreenOf<Self>, Types.FirstScreenHost>(`${id}/FirstScreen`)
    return class extends Base {
      static readonly tree = tree
      static readonly Drawing = Drawing
      static readonly FirstScreen = FirstScreen
      static readonly layer = /*#__PURE__*/ Layer.effectContext(
        Effect.map(make({ routes: tree }), (router) => facesOf(Base, { Drawing, FirstScreen }, router)),
      )
    }
  }

/**
 * The router, which decides each navigation of an app's routes: `make` builds one in
 * an Effect, and `Service` gives one an identity of its own in the graph.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const Router = { make, Service }

// The namespace's types under other names: one that read `Types.Faces` there is
// written as `Faces` in the bundled declarations, which is then the namespace's own.
type RouterFaces<Self> = Faces<Self>
type RouterDrawingOf<Self> = DrawingOf<Self>
type RouterFirstScreenOf<Self> = FirstScreenOf<Self>

export declare namespace Router {
  /** What a router's Layer provides: its `Navigator` under its own class (`Self`), its
   * `Drawing` and its `FirstScreenHost` under the keys it carries.
   *
   * @since 0.2.0
   * @category Navigation
   */
  export type Faces<Self> = RouterFaces<Self>
  /** The identity in the graph of the router `Self`'s renderer face: `Self.Drawing`.
   *
   * @since 0.2.0
   * @category Navigation
   */
  export type DrawingOf<Self> = RouterDrawingOf<Self>
  /** The identity in the graph of the router `Self`'s host face: `Self.FirstScreen`.
   *
   * @since 0.2.0
   * @category Navigation
   */
  export type FirstScreenOf<Self> = RouterFirstScreenOf<Self>
}
