import { Context, Deferred, Effect, FiberSet, Layer, Match as Matching, MutableRef, Option, Ref, Scope, Stream, SubscriptionRef } from "effect"
import { fromPorts } from "../store/Store"
import type { Cache } from "../cache/CachePort"
import type { Loads as InFlight } from "../loads/Loads"
import type { Renderer } from "../Renderer"
import type { CacheRead } from "../store/Store"
import { SessionIdentity } from "../Session"
import type { AnyRouteQuery } from "../query/RouteQuery"
import { appServices, detached } from "../effect/services"
import { InvalidRoutes, NavigationAborted, RouteNotFound } from "../errors"
import { changesFragment, Navigation } from "../../navigation/Navigation"
import { CurrentTree, flatten, rootsOf, selectRoute, sharedIntents, sharedRouteIds } from "../route/Route"
import { address } from "./reads/Addresses"
import { linkState } from "./screen/LinkStates"
import * as Screens from "./screen/Screens"
import * as Generations from "./session/Generations"
import * as Operations from "./navigation/Operations"
import * as Owners from "./session/Owners"
import * as Branches from "./session/Branches"
import * as Loads from "./reads/Loads"
import * as Shipped from "./firstscreen/Shipped"
import * as ResourceReads from "./resources/ResourceReads"
import * as EntryRetention from "./history/EntryRetention"
import * as Resources from "./resources/Resources"
import * as Refresh from "./resources/Refresh"
import * as Runs from "./actions/Runs"
import * as Following from "./resources/Following"
import * as Actions from "./actions/Actions"
import * as Optimism from "./actions/Optimism"
import * as Availability from "./reads/Availability"
import * as Hydration from "./firstscreen/Hydration"
import * as Navigations from "./navigation/Navigations"
import * as FirstScreen from "./firstscreen/FirstScreen"
import * as Sessions from "./session/Sessions"
import * as ScreenWork from "./screen/ScreenWork"
import * as Identity from "./session/Identity"
import * as Config from "./Config"
import type { LevelRead } from "./reads/Loads"
import { formOf, intentOf } from "./actions/Actions"
import type { Committed, DocumentLoad, LoadErrorData, OriginError, RouterState, State } from "./screen/State"

import type { AnyRoute, ErrorOf, AsLayout, MountedRoute, RouteTree } from "../route/Route"

export type { LevelRead }
export type { Drawing, FirstScreenHost, Navigator, RouterOf, RouterOptions } from "./RouterTypes"
import type * as Types from "./RouterTypes"
import type { RouterOf, RouterOptions } from "./RouterTypes"

/** A router: its three faces (`RouterTypes`). */
export interface Router<Rt extends AnyRoute, Tree extends RouteTree<Rt> = RouteTree<Rt>> extends Types.Router<Rt, Tree> {}

type Platform = Navigation | Cache | InFlight | SessionIdentity | Renderer | Scope.Scope

/** A client may run any route operation. A server render only acquires read services. */
export const make = <Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  options: RouterOptions<Rt, Services, Reads, Layouts>,
): Effect.Effect<RouterOf<Rt, Services, Reads, Layouts>, InvalidRoutes, Platform | Services> =>
  Effect.map(makeEngine(options, Effect.context<Services>()), ({ router }) => router)

type InitialRouter<R extends Router<AnyRoute>> =
  & Pick<R, "firstScreen" | "store" | "snapshot" | "tree" | "reload" | "retryResource" | "navigate" | "subscribe" | "link">
  & Pick<Engine<R>, "readResource">

/** Internal SSR entry point. The request owns the prepared guards and their scope. */
export const makeInitial = <Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  options: RouterOptions<Rt, Services, Reads, Layouts>,
  given: ReadonlyMap<MountedRoute, Context.Context<never>>,
): Effect.Effect<InitialRouter<RouterOf<Rt, Services, Reads, Layouts>>, InvalidRoutes, Platform | Reads> => Effect.map(makeEngine(options, Effect.context<Reads>(), given), ({ router, readResource }) => ({
  readResource,
  firstScreen: router.firstScreen,
  store: router.store,
  snapshot: router.snapshot,
  tree: router.tree,
  reload: router.reload,
  retryResource: router.retryResource,
  navigate: router.navigate,
  subscribe: router.subscribe,
  link: router.link,
}))

interface Engine<R> {
  readonly router: R
  readonly readResource: (
    part: { readonly routeId: string; readonly params: object }, url: URL, name: string, query: AnyRouteQuery,
  ) => Effect.Effect<CacheRead, LoadErrorData>
}

const makeEngine = <Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute, R>(
  options: RouterOptions<Rt, Services, Reads, Layouts>,
  context: Effect.Effect<Context.Context<R>, never, R>,
  initialGuards?: ReadonlyMap<MountedRoute, Context.Context<never>>,
): Effect.Effect<Engine<RouterOf<Rt, Services, Reads, Layouts>>, InvalidRoutes, Platform | R> =>
  Effect.gen(function*() {
    // An intent names one action on a branch: a form says no route, and an action's
    // state is told by address and intent. Refused before anything starts.
    const routes = rootsOf(options.routes)
    const intents = sharedIntents(routes)
    const shared = sharedRouteIds(flatten(routes))
    if (intents.length || shared.length) return yield* new InvalidRoutes({ intents, shared })
    const backend = yield* Navigation
    const store = yield* fromPorts
    const scope = yield* Scope.Scope
    // Whose data the store holds: the app's session says, the router follows it.
    const session = yield* SessionIdentity
    /** Whether a screen's resources are delivered to it: not on a server's render. */
    const delivers = options.resources !== false
    const branchRegistry = yield* Branches.registry
    const initialUrl = backend.currentUrl()
    // The engine's own services, built once for this router and only here: every piece
    // reads the same state, and nothing outside the package can provide another.
    const engine = yield* Layer.build(Layer.mergeAll(Owners.layer, Availability.layer, EntryRetention.layer).pipe(
      Layer.provideMerge(Layer.mergeAll(
        Screens.layer(routes, initialUrl),
        Generations.layer,
        ScreenWork.layer,
        Identity.layer(yield* session.current),
        Shipped.layer,
        ResourceReads.layer,
        Optimism.pendingLayer,
        Config.layer({ delivers, onResourceStarted: options.onResourceStarted }),
      )),
    ))
    const { identity } = Context.get(engine, Identity.SessionNow)
    const lifetimes = Context.get(engine, Generations.Lifetimes)
    const { generation } = lifetimes
    yield* Effect.when(store.rotate(MutableRef.get(identity)), Effect.succeed(MutableRef.get(identity) !== ""))
    // The app's services: what every route of the tree needs but what their guards give.
    // Without this fiber's Scope and span: a load, a guard or an action runs with its own.
    // Its tree too: what a guard's redirect to a route finds its address in.
    const services = Context.add(appServices(yield* context), CurrentTree, Option.some<RouteTree>(options.routes))
    /** Whether an address is the router's: of this origin, and of one of its routes. */
    const claims = (url: URL) => url.origin === initialUrl.origin && Option.isSome(selectRoute(routes, url.pathname))
    const operations = yield* Operations.make()
    const { abortAttempt } = operations
    const { fibers: screenFibers } = Context.get(engine, ScreenWork.ScreenWork)
    // Runs what the history or the renderer starts from their own callbacks (a dropped
    // request, a renderer's update) in this scope, and ends with it. Detached: each
    // starts its own trace.
    const fork = yield* detached(FiberSet.makeRuntime<never>())
    const screens = Context.get(engine, Screens.ScreenState)
    const { drawers, ref, now, modify, publishWith } = screens

    // Where a guard led the document's first screen instead, if one did.
    const firstRedirect = MutableRef.make(Option.none<string>())

    // Guards ------------------------------------------------------------------

    const { mounted, liveOwner, boundKeys } = Context.get(engine, Owners.Owners)
    /** The last navigation to take the screen. */
    const shown = yield* Ref.make(0)
    const branches = yield* Branches.make({
      services,
      initialGuards,
      now,
      generation,
      liveOwner,
      shown,
      branchRegistry,
    })

    // The cache -------------------------------------------------------------

    const loads = yield* Loads.make({ generation, servicesFor: branches.servicesFor, branchesOf: branches.branchesOf, borrow: branches.borrow })
    const { readKey, read } = loads

    // Resources -------------------------------------------------------------

    // Late entries: see Shipped.
    const shipped = Context.get(engine, Shipped.ShippedAnswers)
    const availability = Context.get(engine, Availability.LevelAvailability)
    const { isReserved, awaitShipped } = shipped

    const { resourceRead } = Context.get(engine, ResourceReads.ResourceReading)
    // The optimistic changes shown over the screen's data, which its reads consult.
    const { state: overlays } = Context.get(engine, Optimism.PendingChanges)
    const entryRetention = Context.get(engine, EntryRetention.EntryHistory)
    const resources = yield* Resources.make({
      delivers,
      onResourceStarted: options.onResourceStarted,
      screenFibers,
      now,
      modify,
      publishWith,
      generation,
      mounted,
      liveOwner,
      readKey,
      read,
      resourceRead,
      isReserved,
      awaitShipped,
      shownOver: Optimism.shownOver(overlays),
      arrived: Optimism.arrived(overlays),
      onceOf: shipped.first.onceOf,
      persistData: entryRetention.persistData,
      persistResource: entryRetention.persistResource,
    })
    const { refreshBehind } = yield* Refresh.make({
      now,
      liveOwner,
      read,
      persistData: entryRetention.persistData,
      acceptRead: resources.acceptRead,
      refreshResources: resources.refreshResources,
      duringRefresh: resources.duringRefresh,
      arrived: Optimism.arrived(overlays),
    })
    const following = yield* Following.make({
      now,
      modify,
      generation,
      screenFibers,
      mounted,
      liveOwner,
      boundKeys,
      planBindings: resources.planBindings,
      startJobs: resources.startJobs,
      refreshBehind,
      arrived: Optimism.arrived(overlays),
      shownOver: Optimism.shownOver(overlays),
      expired: shipped.releaseExpired,
    })
    const runs = Runs.make({ now, publishWith })

    // Actions -----------------------------------------------------------------

    const optimism = yield* Optimism.make({ now, redraw: resources.redraw, state: overlays })
    const refreshAfterSave = (expired: ReadonlySet<string>) => Effect.suspend(() => {
      const visible = following.visibleKeys()
      return Effect.andThen(shipped.releaseExpired(visible), refreshBehind(undefined, true, expired))
    })
    const { hasAction, submit, act, runAction_ } = yield* Actions.make({
      tree: options.routes, generation, guardBranch: branches.guardBranch, refreshBehind: refreshAfterSave, runs, optimism,
    })


    // Navigations -----------------------------------------------------------

    const navigations = yield* Navigations.make({
      routes,
      claims,
      onScreenReads: options.onScreenReads,
      fork,
      firstRedirect,
      shown,
      screenFibers,
      generation,
      screens,
      operations,
      branches,
      loads,
      resources,
      entryRetention,
      shipped,
      availability,
      runs,
      // A screen drawn catches up with what its keys hold now, and with the changes
      // still pending over them.
      following: { ...following, catchUp: (screen) => Effect.andThen(following.catchUp(screen), optimism.catchUp) },
    })

    // The first screen of the document is numbered before anything can be heard: a
    // navigation the history hands over while the server's answers are still being
    // decoded (a click) is newer than it, and the first never takes the screen after it.
    const { decide, navigateBackend, navigateFragment } = navigations
    const firstId = navigations.nextNavigation()
    yield* backend.listen({
      acts: (url, formData, _key, source) => {
        if (initialGuards !== undefined) return false
        const claimed = Option.filter(intentOf(formData), (intent) => hasAction(url, intent))
        // Several at once, and none stops a navigation or another action.
        for (const intent of Option.toArray(claimed)) runAction_(Effect.ignore(submit(url, intent, formData, source)))
        return Option.isSome(claimed)
      },
      claims,
      decide,
      // Whoever waits for it is told: one nobody waits for is told to nobody.
      dropped: (request) => {
        fork(abortAttempt(request.info, address(request.url)))
      },
    })


    yield* Hydration.make({ routes, initialUrl, identity, shipped }, options.hydrate)



    const firstDrawn = yield* FirstScreen.make({ routes, initialUrl, firstId, navigations, entryRetention, shipped, availability })
    yield* Sessions.make({ identity, generations: lifetimes, screenFibers, screens, shipped, runs, navigations, resetOptimism: Optimism.reset(overlays) })

    // Every route of the tree, the one the router's state and errors are typed by, its
    // layouts marked.
    type Tree = Rt | AsLayout<Layouts>
    // Only this engine publishes the state. Its routeId selects the same descriptor
    // whose loader, guard or action supplied the erased fields.
    const typed = <S extends State>(state: S) => state as RouterState<Tree> & Pick<S, "linkFailure">
    /** A navigation `router.navigate` starts and waits for, by the token it sends with it. */
    const asked = (url: URL, history: "push" | "replace", key: Option.Option<string>) =>
      operations.awaitOperation(address(url), (token) => {
        navigateBackend(url, history, { token, key: Option.getOrNull(key) })
      }).pipe(
        // The publication carried by this attempt, even when another navigation has since drawn.
        Effect.mapError((failure) => failure instanceof NavigationAborted
          ? failure
          : typed(failure).linkFailure.error),
      )

    const router: RouterOf<Rt, Services, Reads, Layouts> = {
      tree: options.routes,
      // The state, read typed by the routes (see `typed`).
      state: Effect.map(SubscriptionRef.get(ref), typed),
      changes: Stream.map(SubscriptionRef.changes(ref), typed),
      snapshot: () => typed(now()),
      subscribe: (drawer, options) => {
        const draw = (state: State) => drawer(typed(state))
        drawers.set(draw, options?.render === true)
        return () => drawers.delete(draw)
      },
      navigate: Effect.fn("Router.navigate")(function*(raw: string, { history = "push", key }: {
        readonly key?: string
        readonly history?: "push" | "replace"
      } = {}) {
        const url = new URL(raw, backend.currentUrl())
        const href = address(url)
        return yield* Matching.value({
          closed: scope.state._tag === "Closed",
          fragment: changesFragment(backend.currentUrl(), url),
          document: !claims(url),
        }).pipe(
          Matching.when({ closed: true }, (): Effect.Effect<Committed | DocumentLoad, NavigationAborted | OriginError<ErrorOf<Tree>>> =>
            Effect.fail(new NavigationAborted({ href }))),
          Matching.when({ fragment: true }, () => navigateFragment(url, history)),
          // Not the router's: the browser loads it as a document.
          Matching.when({ document: true }, () =>
            Effect.sync((): DocumentLoad => {
              backend.navigate(url.href, { history, info: {} })
              return { _tag: "DocumentLoad", href }
            })),
          Matching.orElse(() => asked(url, history, Option.fromUndefinedOr(key))),
        )
      }),
      back: Effect.sync(() => backend.traverse(-1)),
      forward: Effect.sync(() => backend.traverse(1)),
      reload: Effect.sync(() => backend.reload({})),
      retryResource: resources.retryResource,
      link: linkState(backend.currentUrl),
      submit: (raw, formData, source = null) =>
        Effect.suspend(() => {
          const url = new URL(raw, backend.currentUrl())
          return Option.match(intentOf(formData), {
            onNone: () => Effect.fail(new RouteNotFound({ href: address(url) })),
            onSome: (intent) => submit(url, intent, formData, source),
          })
        }),
      act: (route, intent, raw, fields = {}) =>
        // What the action of this route and name gives, and fails with.
        Effect.suspend(() => act(new URL(raw, backend.currentUrl()), intent, formOf(intent, fields), route)),
      store,
      firstScreen: Deferred.await(firstDrawn),
      redirected: () => Option.getOrNull(MutableRef.get(firstRedirect)),
      forScreen: screens.forScreen,
    }
    const readResource: Engine<typeof router>["readResource"] = (part, url, name, query) =>
      Option.match(Option.filter(liveOwner(part), (owner) => owner.found.route.id === part.routeId), {
        onNone: () => Effect.die(new Error(`No active owner for resource ${part.routeId}.${name}`)),
        onSome: ({ found }) => Effect.flatMap(resourceRead(found, url, name, query), (read) => readKey(read, Option.exists(store.peek(read.key), (held) => held.stale))),
      })
    return { router, readResource }
  }).pipe(Effect.withSpan("Router.make"))

/**
 * A router with an identity of its own in the graph: a service class, typed by its
 * tree, that whoever needs it asks for (`yield* Shop`) without its pages. Two routers
 * of one graph have two ids, of one tree or of two. `layer` builds it on its own, with
 * nothing drawing it (a test, a process with no document); on the web,
 * `WebRouter.define({ router: Shop, pages })` mounts it with its views.
 *
 * ```ts
 * class Shop extends Router.Service<Shop>()("app/Shop", Route.tree([
 *   { path: "/", route: catalog },
 *   { path: "/products/:id", route: product },
 * ])) {}
 * ```
 */
export interface ServiceClass<Self, Id extends string, Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>
  extends Context.ServiceClass<Self, Id, RouterOf<Rt, Services, Reads, Layouts>>
{
  /** Its routes, each at its path. */
  readonly tree: RouteTree<Rt, Services, Reads, Layouts>
  /** The router on its own, closed with the Layer's scope. */
  readonly layer: Layer.Layer<Self, InvalidRoutes, Navigation | Cache | InFlight | SessionIdentity | Renderer | Services>
}

export const Service = <Self>() =>
<const Id extends string, Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  id: Id,
  tree: RouteTree<Rt, Services, Reads, Layouts>,
): ServiceClass<Self, Id, Rt, Services, Reads, Layouts> => {
  const Base = Context.Service<Self, RouterOf<Rt, Services, Reads, Layouts>>()(id)
  return class extends Base {
    static readonly tree = tree
    static readonly layer = Layer.effect(Base, make({ routes: tree }))
  }
}

export const Router = { make, Service }
