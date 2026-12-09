import {
  Array as Arr,
  Boolean as Bool,
  Context,
  Deferred,
  Effect,
  Fiber,
  FiberSet,
  Layer,
  Match as Matching,
  MutableRef,
  Option,
  Ref,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect"
import { fromPorts } from "./Store"
import type { Cache } from "./CachePort"
import type { Loads as InFlight } from "./Loads"
import type { Renderer } from "./Renderer"
import type { CacheRead, StoreShape } from "./Store"
import { SessionIdentity } from "./Session"
import { ScreenId } from "./Ids"
import type { AnyRouteQuery } from "./RouteQuery"
import { appServices, detached } from "./services"
import {
  InvalidRoutes,
  NavigationAborted,
  RouteNotFound,
  ActionError,
} from "./errors"
import { changesFragment, Navigation } from "../navigation/Navigation"
import { CurrentTree, flatten, rootsOf, selectRoute, sharedIntents, sharedRouteIds } from "./Route"
import { address } from "./router/Addresses"
import * as Screens from "./router/Screens"
import * as Generations from "./router/Generations"
import * as Operations from "./router/Operations"
import * as Owners from "./router/Owners"
import * as Branches from "./router/Branches"
import * as Loads from "./router/Loads"
import * as Shipped from "./router/Shipped"
import * as ResourceReads from "./router/ResourceReads"
import * as EntryRetention from "./router/EntryRetention"
import * as Resources from "./router/Resources"
import * as Refresh from "./router/Refresh"
import * as Runs from "./router/Runs"
import * as Following from "./router/Following"
import * as Actions from "./router/Actions"
import * as Optimism from "./router/Optimism"
import * as Availability from "./router/Availability"
import * as Hydration from "./router/Hydration"
import * as Navigations from "./router/Navigations"
import * as FirstScreen from "./router/FirstScreen"
import * as Sessions from "./router/Sessions"
import type { LevelRead } from "./router/Loads"
import type { Hydrate } from "./router/Shipped"
import { intentOf } from "./router/Actions"
import type {
  ActionRunOf,
  Committed,
  DocumentLoad,
  LinkFailure,
  LinkState,
  LoadErrorData,
  OriginError,
  Pending,
  RouterState,
  State,
} from "./router/State"

import type {
  ActionErrorOf,
  ActionFailureOf,
  ActionResultOf,
  IntentOf,
  AnyRoute,
  ErrorOf,
  AsLayout,
  MountedRoute,
  RouteTree,
} from "./Route"

export interface RouterOptions<Rt extends AnyRoute = AnyRoute, Services = unknown, Reads = unknown, Layouts extends AnyRoute = AnyRoute> {
  /** The app's routes, each at its path (`Route.tree`). */
  readonly routes: RouteTree<Rt, Services, Reads, Layouts>
  /** Whether a screen's resources are delivered to it. Defaults to true; a server
   * that renders the first screen leaves them to the client, and only starts those
   * that are queries, into its store, as soon as their route's data is here. */
  readonly resources?: boolean
  /** Told of each resource's load started before its screen commits, with the fiber
   * of its answer: a server ships that answer instead of loading it again. */
  readonly onResourceStarted?: (key: string, answer: Fiber.Fiber<CacheRead, LoadErrorData>) => void
  /** Told, as a Ready or Failed screen is decided, of the read each of its levels that
   * loaded was drawn with (outermost first): a server ships those answers, with the
   * time each had left, and the `no-store` ones the screen it drew read. */
  readonly onScreenReads?: (screenId: ScreenId, reads: ReadonlyArray<LevelRead>) => void
  /** Entries a server's render shipped (`ServerPayload.entries`): those the first
   * screen reads are put in the store as answers of the network, before it is
   * decided, so it is drawn from them at once. */
  readonly hydrate?: Hydrate
}


export interface Router<Rt extends AnyRoute, Tree extends RouteTree<Rt> = RouteTree<Rt>> {
  /** The tree it was made from: what matches and links its addresses. */
  readonly tree: Tree
  /** Reads the current state. All writes are owned by the router. */
  readonly state: Effect.Effect<RouterState<Rt>>
  readonly changes: Stream.Stream<RouterState<Rt>>
  /** The state now, for a renderer that has to draw inside the commit. */
  readonly snapshot: () => RouterState<Rt>
  /** Called synchronously on every change: a renderer that draws inside the commit
   * (its history may need the screen drawn before the commit ends) cannot wait for
   * a fiber. */
  readonly subscribe: (listener: (state: RouterState<Rt>) => void, options?: {
    /** A renderer's synchronous drawing is part of a successful commit. */
    readonly render?: boolean
  }) => () => void
  readonly navigate: (
    href: string,
    options?: { readonly key?: string; readonly history?: "push" | "replace" },
  ) => Effect.Effect<Committed | DocumentLoad, NavigationAborted | OriginError<ErrorOf<Rt>>>
  readonly back: Effect.Effect<void>
  readonly forward: Effect.Effect<void>
  /** Loads the screen again from the network. */
  readonly reload: Effect.Effect<void>
  /** Re-read only the mounted resources bound to this query key. */
  readonly retryResource: (key: string) => Effect.Effect<void>
  readonly link: <E>(state: { readonly pending: Pending | null; readonly linkFailure: LinkFailure<E> | null }, href: string, key?: string) => LinkState<E>
  /** Runs the action a form would: what a posted `<form>` does, for code and tests.
   * Fails with the action's typed error; the URL and the history stay as they are. */
  readonly submit: (
    href: string,
    formData: FormData,
    /** What sent it, for its state among `runs`: a button, say. */
    source?: unknown,
  ) => Effect.Effect<unknown, ActionError<ActionErrorOf<Rt>> | RouteNotFound>
  /** The latest run sent from a source, in a state: what that button shows. */
  readonly actionOf: <Run extends { readonly source: unknown }>(state: { readonly runs: ReadonlyArray<Run> }, source: unknown) => Run | null
  /** The same, now. */
  readonly actionState: (source: unknown) => Effect.Effect<ActionRunOf<Rt> | null>
  /** Calls `listener` now and whenever the latest run of a source changes. */
  readonly onAction: (source: unknown, listener: (run: ActionRunOf<Rt> | null) => void) => () => void
  /** Runs one action of a route, by its name, at an address of that route: typed by
   * the action, what it gives and what it fails with. `fields` are the form's,
   * which its `input` schema decodes. Fails with `RouteNotFound` when the address is
   * not the route's. */
  readonly act: <R extends Rt, K extends IntentOf<R>>(
    route: R,
    intent: K,
    href: string,
    fields?: Readonly<Record<string, string>>,
  ) => Effect.Effect<ActionResultOf<R, K>, ActionError<ActionFailureOf<R, K>> | RouteNotFound>
  /** The store the router reads through: the current value of each thing,
   * shared by every route. A value written here reaches every screen showing it. */
  readonly store: StoreShape
  /** Done once the document's first screen is drawn (Ready, Failed, NotFound or
   * Invalid; a Loading one of an `immediate` commit counts too): what a server waits
   * for before it renders. */
  readonly firstScreen: Effect.Effect<void>
  /** Where a guard led the document's first screen instead (`Route.redirect`), if one
   * did: what a server answers with a 302. */
  readonly redirected: () => string | null
  /** Runs an effect for the screen on display: it is interrupted when another screen
   * (another `screenId`) takes its place, and lives on through updates in place. */
  readonly forScreen: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<Fiber.Fiber<A, E>>
}


export type { LevelRead }

type Platform = Navigation | Cache | InFlight | SessionIdentity | Renderer | Scope.Scope

/** The tree describes route addresses. Router state also marks the routes mounted as layouts. */
export type RouterOf<Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute> =
  Router<Rt | AsLayout<Layouts>, RouteTree<Rt, Services, Reads, Layouts>>

/** A client may run any route operation. A server render only acquires read services. */
export const make = <Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  options: RouterOptions<Rt, Services, Reads, Layouts>,
): Effect.Effect<RouterOf<Rt, Services, Reads, Layouts>, InvalidRoutes, Platform | Services> =>
  Effect.map(makeEngine(options, Effect.context<Services>()), ({ router }) => router)

type InitialRouter<R extends Router<AnyRoute>> =
  & Pick<R, "firstScreen" | "store" | "snapshot" | "tree" | "reload" | "retryResource" | "navigate" | "subscribe" | "actionOf" | "link">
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
  actionOf: router.actionOf,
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
    const identity = MutableRef.make(yield* session.current)
    /** Whether a screen's resources are delivered to it: not on a server's render. */
    const delivers = options.resources !== false
    const branchRegistry = yield* Branches.registry
    const lifetimes = yield* Generations.make()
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
    const screenFibers = yield* FiberSet.make<unknown, unknown>()
    // Runs what the history or the renderer starts from their own callbacks (a dropped
    // request, a renderer's update) in this scope, and ends with it. Detached: each
    // starts its own trace.
    const fork = yield* detached(FiberSet.makeRuntime<never>())
    const initialUrl = backend.currentUrl()
    const screens = yield* Screens.make(routes, initialUrl)
    const { drawers, ref, now, modify, publishWith } = screens

    // Where a guard led the document's first screen instead, if one did.
    const firstRedirect = MutableRef.make(Option.none<string>())

    // Guards ------------------------------------------------------------------

    const { mounted, liveOwner, boundKeys } = Owners.make(generation)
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
    const shipped = yield* Shipped.make()
    const availability = yield* Availability.make(shipped.first)
    const { isReserved, awaitShipped } = shipped

    const resourceRead = yield* ResourceReads.make()
    // The optimistic changes shown over the screen's data, which its reads consult.
    const overlays = yield* Optimism.overlays
    const entryRetention = yield* EntryRetention.make({ identity, now, resourceRead })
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
    /** The latest run a source sent, if it sent one. */
    const sourceRun = <Run extends { readonly source: unknown }>(state: { readonly runs: ReadonlyArray<Run> }, source: unknown) =>
      Option.flatMap(Option.fromNullishOr(source), (source) => Arr.findFirst(state.runs, (run) => run.source === source))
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
      link: (state, raw, key) => {
        const href = address(new URL(raw, backend.currentUrl()))
        const same = (pending: Pending) => pending.href === href && (key === undefined || pending.key === key)
        // Under way wins: a link being followed again says so, not how it went before.
        return Bool.match(Option.exists(Option.fromNullOr(state.pending), same), {
          onTrue: () => ({ _tag: "Loading", href }) as const,
          onFalse: () =>
            Option.match(Option.filter(Option.fromNullOr(state.linkFailure), same), {
              onNone: () => ({ _tag: "Idle", href }) as const,
              onSome: ({ error }) => ({ _tag: "Failed", href, error }) as const,
            }),
        })
      },
      submit: (raw, formData, source = null) =>
        Effect.suspend(() => {
          const url = new URL(raw, backend.currentUrl())
          return Option.match(intentOf(formData), {
            onNone: () => Effect.fail(new RouteNotFound({ href: address(url) })),
            onSome: (intent) => submit(url, intent, formData, source),
          })
        }),
      actionOf: (state, source) => Option.getOrNull(sourceRun(state, source)),
      actionState: (source) => Effect.sync(() => Option.getOrNull(sourceRun(typed(now()), source))),
      onAction: (source, listener) => {
        const last = MutableRef.make(sourceRun(typed(now()), source))
        listener(Option.getOrNull(MutableRef.get(last)))
        const drawer = (state: State) => {
          const run = sourceRun(typed(state), source)
          // Told once: a state that leaves the run as it was says nothing.
          if (Option.getOrNull(run) !== Option.getOrNull(MutableRef.getAndSet(last, run))) listener(Option.getOrNull(run))
        }
        drawers.set(drawer, false)
        return () => drawers.delete(drawer)
      },
      act: (route, intent, raw, fields = {}) =>
        Effect.suspend(() => {
          const formData = new FormData()
          for (const [name, value] of Object.entries(fields)) formData.set(name, value)
          formData.set("intent", intent)
          // What the action of this route and name gives, and fails with.
          return act(new URL(raw, backend.currentUrl()), intent, formData, route)
        }),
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
