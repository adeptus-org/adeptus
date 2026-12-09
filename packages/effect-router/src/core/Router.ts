import {
  Array as Arr,
  Boolean as Bool,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  Layer,
  Match as Matching,
  MutableHashMap,
  MutableRef,
  Option,
  Ref,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect"
import { Store } from "./Store"
import type { CacheRead, StoreShape } from "./Store"
import { SessionIdentity } from "./Session"
import { ScreenId } from "./Ids"
import { unsafeCoerce } from "./coerce"
import { appServices, detached } from "./services"
import {
  InvalidRoutes,
  NavigationAborted,
  RouteNotFound,
  ActionError,
} from "./errors"
import { changesFragment, Navigation } from "../navigation/Navigation"
import { CurrentTree, isDecoded, match, matchChain, rank, selectRoute, sharedIntents } from "./Route"
import { Screen } from "./router/State"
import { address, dataKeyOf } from "./router/Addresses"
import { reportBackground, reportDrawFailure } from "./router/Background"
import * as Screens from "./router/Screens"
import * as Generations from "./router/Generations"
import * as Operations from "./router/Operations"
import * as Owners from "./router/Owners"
import * as Branches from "./router/Branches"
import * as Loads from "./router/Loads"
import { dataCodecOf, queryAt } from "./router/Loads"
import * as Shipped from "./router/Shipped"
import * as ResourceReads from "./router/ResourceReads"
import * as Persistence from "./router/Persistence"
import * as Resources from "./router/Resources"
import * as Refresh from "./router/Refresh"
import * as Runs from "./router/Runs"
import * as Following from "./router/Following"
import * as Actions from "./router/Actions"
import * as Hydration from "./router/Hydration"
import * as Navigations from "./router/Navigations"
import { rendering } from "./router/Navigations"
import type { LevelRead } from "./router/Loads"
import type { Hydrate } from "./router/Shipped"
import { intentOf } from "./router/Actions"
import { branchOf } from "./router/Loads"
import type {
  ActionErrorData,
  ActionRunData,
  ActionRunOf,
  Committed,
  DocumentLoad,
  Found,
  LinkState,
  LoadErrorData,
  OriginError,
  OriginErrorData,
  Pending,
  RouterState,
  ScreenData,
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
  /** Told of each resource's load started before its screen commits, with its answer:
   * a server ships that answer instead of loading it again. */
  readonly onResourceStarted?: (key: string, answer: Effect.Effect<CacheRead, LoadErrorData>) => void
  /** Contexts already acquired by the server for this request's initial branch. */
  readonly initialGuards?: ReadonlyMap<MountedRoute, Context.Context<never>>
  /** Told, as a Ready screen is decided, of the read each of its levels was drawn with
   * (outermost first): a server ships the `no-store` ones the screen it drew read. */
  readonly onScreenReads?: (screenId: ScreenId, reads: ReadonlyArray<LevelRead>) => void
  /** Entries a server's render shipped (`ServerPayload.entries`): those the first
   * screen reads are put in the store as answers of the network, before it is
   * decided, so it is drawn from them at once. */
  readonly hydrate?: Hydrate
}


export interface Router<Rt extends AnyRoute> {
  /** The tree it was made from: what matches and links its addresses. */
  readonly tree: RouteTree<Rt, unknown, unknown, AnyRoute>
  readonly state: SubscriptionRef.SubscriptionRef<RouterState<Rt>>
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
  readonly link: (state: RouterState<Rt>, href: string, key?: string) => LinkState<ErrorOf<Rt>>
  /** Runs the action a form would: what a posted `<form>` does, for code and tests.
   * Fails with the action's typed error; the URL and the history stay as they are. */
  readonly submit: (
    href: string,
    formData: FormData,
    /** What sent it, for its state among `runs`: a button, say. */
    source?: unknown,
  ) => Effect.Effect<unknown, ActionError<ActionErrorOf<Rt>> | RouteNotFound>
  /** The latest run sent from a source, in a state: what that button shows. */
  readonly actionOf: (state: RouterState<Rt>, source: unknown) => ActionRunOf<Rt> | null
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
  /** Runs an effect for the screen on display: it is interrupted when another takes its place. */
  readonly forScreen: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<Fiber.Fiber<A, E>>
}


export type { LevelRead }

export const make = <Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  options: RouterOptions<Rt, Services, Reads, Layouts>,
  // The routes of the tree: their screens, and the services every loader, resource and
  // action of the whole tree needs, but what a layout's guards give the routes under it.
): Effect.Effect<Router<Rt | AsLayout<Layouts>>, InvalidRoutes, Navigation | Store | SessionIdentity | Scope.Scope | Services> =>
  Effect.gen(function*() {
    // An intent names one action on a branch: a form says no route, and an action's
    // state is told by address and intent. Refused before anything starts.
    yield* Arr.match(sharedIntents(options.routes.mounted), {
      onEmpty: () => Effect.void,
      onNonEmpty: (intents) => Effect.fail(new InvalidRoutes({ intents })),
    })
    const backend = yield* Navigation
    const store = yield* Store
    const scope = yield* Scope.Scope
    // Whose data the store holds: the app's session says, the router follows it.
    const session = yield* SessionIdentity
    const identity = MutableRef.make(yield* session.current)
    /** Whether a screen's resources are delivered to it: not on a server's render. */
    const delivers = options.resources !== false
    const branchRegistry = yield* Branches.registry
    const { generations, generation, newGeneration } = yield* Generations.make()
    yield* Effect.when(store.rotate(MutableRef.get(identity)), Effect.succeed(MutableRef.get(identity) !== ""))
    // The app's services: what every route of the tree needs but what their guards give.
    // Without this fiber's Scope and span: a load, a guard or an action runs with its own.
    // Its tree too: what a guard's redirect to a route finds its address in.
    const services = Context.add(appServices(yield* Effect.context<Services>()), CurrentTree, Option.some<RouteTree>(options.routes))
    const routes = rank(options.routes.mounted)
    /** Whether an address is the router's: of this origin, and of one of its routes. */
    const claims = (url: URL) => url.origin === initialUrl.origin && Option.isSome(selectRoute(routes, url.pathname))
    const operations = yield* Operations.make()
    const { tokens, tokenCount, abortAttempt } = operations
    const screenFibers = yield* FiberSet.make<unknown, unknown>()
    // Runs what the history or the renderer starts from their own callbacks (a dropped
    // request, a renderer's update) in this scope, and ends with it. Detached: each
    // starts its own trace.
    const fork = yield* detached(FiberSet.makeRuntime<never>())
    const initialUrl = backend.currentUrl()
    const screens = yield* Screens.make(routes, initialUrl)
    const { drawers, nextScreen, ref, now, modify, publishWith, publish } = screens

    // Where a guard led the document's first screen instead, if one did.
    const firstRedirect = MutableRef.make(Option.none<string>())

    // Guards ------------------------------------------------------------------

    const { mounted, liveOwner, boundKeys } = Owners.make(generation)
    /** The last navigation to take the screen. */
    const shown = yield* Ref.make(0)
    const branches = yield* Branches.make({
      services,
      initialGuards: options.initialGuards,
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
    const { reserved, releaseReserved, failedForFirst, onceForFirst, awaitShipped } = shipped

    const resourceRead = yield* ResourceReads.make<Services>()
    const persistence = yield* Persistence.make({ identity, now, generation, resourceRead })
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
      reserved,
      awaitShipped,
      persistData: persistence.persistData,
      persistResource: persistence.persistResource,
    })
    const { refreshBehind } = yield* Refresh.make({
      now,
      liveOwner,
      read,
      persistData: persistence.persistData,
      acceptRead: resources.acceptRead,
      refreshResources: resources.refreshResources,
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
    })
    const runs = Runs.make({ now, publishWith })
    const { byIntent, bySource } = runs

    // Actions -----------------------------------------------------------------

    const { hasAction, runAction, runAction_ } = yield* Actions.make({ routes, now, generation, guardBranch: branches.guardBranch, refreshBehind, runs })


    // Navigations -----------------------------------------------------------

    const { nextNavigation, ownRequest, decide, decideAs, counted, navigateBackend, navigateFragment } = yield* Navigations.make({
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
      persistence,
      shipped,
      runs,
      following,
    })

    // The first screen of the document is numbered before anything can be heard: a
    // navigation the history hands over while the server's answers are still being
    // decoded (a click) is newer than it, and the first never takes the screen after it.
    const firstId = nextNavigation()
    yield* backend.listen({
      acts: (url, formData, _key, source) => {
        const claimed = Option.filter(intentOf(formData), (intent) => hasAction(url, intent))
        // Several at once, and none stops a navigation or another action.
        for (const intent of Option.toArray(claimed)) runAction_(Effect.ignore(runAction(url, intent, formData, Option.none(), source)))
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

    // The first screen of the document. With data its entry kept (a reload, a
    // traversal into a fresh document) that is drawn at once and loaded again
    // behind it, so the router waits for it here: nothing reaches the network.
    // With nothing kept (an address typed or followed from elsewhere) the router
    // starts on the Loading screen, which an outlet draws as the route's
    // loadingView, and the data replaces it when it comes.
    // Numbered before the history was listened to (`firstId`): whatever came after it is newer.
    const firstDrawn = yield* Deferred.make<void>()
    yield* Effect.addFinalizer(() => Effect.andThen(Effect.sync(() => onceForFirst.clear()), Deferred.interrupt(firstDrawn)))

    const first = decideAs({ ...ownRequest(backend.activation()), url: initialUrl, initial: true }, firstId).pipe(
      Effect.flatMap(rendering),
      // The server's no-store answers were for this decision alone: they go however it ends.
      Effect.onExit((exit) => Effect.andThen(Effect.sync(() => onceForFirst.clear()), Deferred.done(firstDrawn, exit))),
    )
    // Kept: in the entry, or in the store's storage (a reload over sessionStorage
    // or localStorage). Either is drawn without the network, so it is waited for.
    /** Whether every level of the first screen's branch can be drawn without the network. */
    const branchAtHand = Effect.flatMap(matchChain(routes, initialUrl), (chain) =>
      Effect.forEach(Option.getOrElse(Option.flatMap(chain, branchOf), (): ReadonlyArray<Found> => []), (at) => {
        const key = dataKeyOf(at, initialUrl)
        return Bool.match(onceForFirst.has(key) || failedForFirst.has(key), {
          onTrue: () => Effect.succeed(true),
          onFalse: () =>
            Option.match(dataCodecOf(at, initialUrl), {
              onNone: () => Effect.succeed(false),
              onSome: (codec) => store.holds(key, codec),
            }),
        })
      })).pipe(Effect.map(Arr.every((held) => held)))
    const kept = yield* Option.match(Option.filter(yield* match(routes, initialUrl), isDecoded), {
      onNone: () => Effect.succeed(false),
      onSome: (found) =>
        Effect.gen(function*() {
          return Option.isSome(yield* persistence.keptData(found, initialUrl, backend.currentState())) ||
            // Its failure, shipped by a server's render: drawn without the network too.
            failedForFirst.has(dataKeyOf(found, initialUrl)) ||
            // The server's no-store answer, with every level of the branch at hand: the
            // first screen is decided from them, so the first drawing is that screen.
            (onceForFirst.has(dataKeyOf(found, initialUrl)) && (yield* branchAtHand)) ||
            // In the store already (hydrated from a server's render), or in its storage.
            ((found.route.persists || Option.isSome(queryAt(found, initialUrl))) &&
              (yield* store.holds(dataKeyOf(found, initialUrl), Option.getOrUndefined(dataCodecOf(found, initialUrl)))))
        }),
    })
    yield* Bool.match(kept, {
      onTrue: () => first,
      // Not waited for: it outlives the span the router is made under.
      onFalse: () => Effect.forkIn(detached(first), scope),
    })

    // Another session (Bob where Alice was, without a navigation): nothing of Alice's is
    // shown a moment longer. The store moves to Bob's (her loads under way interrupted,
    // so a late answer is never written), the screen of the address goes to its loading
    // state at once, and is decided again for Bob, as a reload would.
    /** A screen with nothing of the session before: one that had data waits for it again. */
    const cleared = Screen.match({
      Ready: (screen): ScreenData => ({ _tag: "Loading", screenId: nextScreen(), href: screen.href, routeId: screen.routeId, params: screen.params, search: screen.search }),
      Failed: (screen): ScreenData => ({ _tag: "Loading", screenId: nextScreen(), href: screen.href, routeId: screen.routeId, params: screen.params, search: screen.search }),
      Loading: (screen): ScreenData => screen,
      Invalid: (screen): ScreenData => screen,
      NotFound: (screen): ScreenData => screen,
    })
    const onIdentity = Effect.fn("Router.onIdentity")(function*(next: string) {
      yield* Effect.when(
        Effect.gen(function*() {
          MutableRef.set(identity, next)
          // What a server's render answered was for the session before.
          onceForFirst.clear()
          // What guards let open was for the session before: they run again. What a
          // server's render was still sending was for it too: released, never adopted.
          const previous = generation()
          const nextGeneration = yield* newGeneration
          MutableRef.set(generations, nextGeneration)
          byIntent.clear()
          bySource.clear()
          yield* publish({ screen: cleared(now().screen), actions: {}, runs: [], pending: null, origin: null, linkFailure: null })
            .pipe(Effect.catchCause(reportDrawFailure))
          // The new session is ready only once its store is its own; what waits for it is
          // told how that ended, a failure too. A cleanup of the session before that fails
          // is logged: it does not keep the new one from starting.
          yield* Effect.gen(function*() {
            yield* Scope.close(previous.scope, Exit.interrupt())
              .pipe(Effect.catchCause(reportBackground("The session before could not be cleaned up")))
            yield* releaseReserved
            yield* FiberSet.clear(screenFibers)
            reserved.clear()
            yield* store.rotate(next)
          }).pipe(Effect.onExit((exit) => Deferred.done(nextGeneration.ready, exit)))
          const request = ownRequest("reload")
          const id = nextNavigation()
          yield* Effect.forkIn(Effect.flatMap(counted(decideAs(request, id)), rendering), nextGeneration.scope)
        }),
        Effect.sync(() => next !== MutableRef.get(identity)),
      )
    })
    // One change that fails is logged, and the next one is still followed. So is the
    // end of the app's own stream, were it to break: nobody waits for this fiber.
    yield* Effect.forkIn(
      detached(Stream.runForEach(session.changes, (next) =>
        onIdentity(next).pipe(Effect.catchCause(reportBackground("The router could not move to the session's new identity")))).pipe(
          Effect.catchCause(reportBackground("The session's identity is no longer followed")),
        )),
      scope,
    )

    // Every route of the tree, the one the router's state and errors are typed by, its
    // layouts marked.
    type Tree = Rt | AsLayout<Layouts>
    /** The latest run a source sent, if it sent one. */
    const sourceRun = (state: State, source: unknown): Option.Option<ActionRunData> =>
      Option.flatMap(Option.fromNullishOr(source), (source) => Arr.findFirst(state.runs, (run) => run.source === source))
    // The state handed out: the router's own, read typed by the routes that made it.
    const typed = (state: State) => unsafeCoerce<RouterState<Tree>>(state)
    // A run, read typed by the action of the route it names: null, as a view is handed
    // it, when there is none.
    const typedRun = (run: Option.Option<ActionRunData>) => unsafeCoerce<ActionRunOf<Tree> | null>(Option.getOrNull(run))
    // An action's error, typed by the action that failed with it.
    const typedActionError = (error: ActionErrorData | RouteNotFound) =>
      unsafeCoerce<ActionError<ActionErrorOf<Tree>> | RouteNotFound>(error)

    /** A navigation `router.navigate` starts and waits for, by the token it sends with it. */
    const asked = (url: URL, history: "push" | "replace", key: Option.Option<string>) =>
      Effect.gen(function*() {
        const token = `navigation:${MutableRef.incrementAndGet(tokenCount)}`
        const deferred = yield* Deferred.make<Committed | DocumentLoad, NavigationAborted | OriginErrorData>()
        MutableHashMap.set(tokens, token, { token, deferred, href: address(url), attempt: 0 })
        return yield* Effect.suspend(() => {
          navigateBackend(url, history, { token, key: Option.getOrNull(key) })
          return Deferred.await(deferred)
        }).pipe(
          Effect.ensuring(Effect.sync(() => MutableHashMap.remove(tokens, token))),
          // A load error the navigation's own route failed with, typed by it.
          Effect.mapError((error) => unsafeCoerce<NavigationAborted | OriginError<ErrorOf<Tree>>>(error)),
        )
      })

    const router: Router<Tree> = {
      tree: unsafeCoerce<RouteTree<Tree, unknown, unknown, AnyRoute>>(options.routes),
      // The state, read typed by the routes (see `typed`).
      state: unsafeCoerce<SubscriptionRef.SubscriptionRef<RouterState<Tree>>>(ref),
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
            onSome: (intent) => runAction(url, intent, formData, Option.none(), source).pipe(Effect.mapError(typedActionError)),
          })
        }),
      actionOf: (state, source) => typedRun(sourceRun(state, source)),
      actionState: (source) => Effect.sync(() => typedRun(sourceRun(now(), source))),
      onAction: (source, listener) => {
        const last = MutableRef.make(sourceRun(now(), source))
        listener(typedRun(MutableRef.get(last)))
        const drawer = (state: State) => {
          const run = sourceRun(state, source)
          // Told once: a state that leaves the run as it was says nothing.
          if (Option.getOrNull(run) !== Option.getOrNull(MutableRef.getAndSet(last, run))) listener(typedRun(run))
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
          return runAction(new URL(raw, backend.currentUrl()), intent, formData, Option.some(route), null).pipe(
            Effect.map((result) => unsafeCoerce<ActionResultOf<typeof route, typeof intent>>(result)),
            Effect.mapError((error) => unsafeCoerce<ActionError<ActionFailureOf<typeof route, typeof intent>> | RouteNotFound>(error)),
          )
        }),
      store,
      firstScreen: Deferred.await(firstDrawn),
      redirected: () => Option.getOrNull(MutableRef.get(firstRedirect)),
      forScreen: (effect) => FiberSet.run(screenFibers, effect),
    }
    return router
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
  extends Context.ServiceClass<Self, Id, Router<Rt | AsLayout<Layouts>>>
{
  /** Its routes, each at its path. */
  readonly tree: RouteTree<Rt, Services, Reads, Layouts>
  /** The router on its own, closed with the Layer's scope. */
  readonly layer: Layer.Layer<Self, InvalidRoutes, Navigation | Store | SessionIdentity | Services>
}

export const Service = <Self>() =>
<const Id extends string, Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  id: Id,
  tree: RouteTree<Rt, Services, Reads, Layouts>,
): ServiceClass<Self, Id, Rt, Services, Reads, Layouts> => {
  const Base = Context.Service<Self, Router<Rt | AsLayout<Layouts>>>()(id)
  return class extends Base {
    static readonly tree = tree
    static readonly layer = Layer.effect(Base, make({ routes: tree }))
  }
}

export const Router = { make, Service }
