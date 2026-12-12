import { Array as Arr, Context, Deferred, Effect, Layer, Match as Matching, MutableRef, Option, Ref, Scope, Stream, SubscriptionRef } from "effect"
import { fromPorts } from "../store/Store"
import type { Cache } from "../cache/CachePort"
import type { Loads as InFlight } from "../loads/Loads"
import type { Renderer } from "../Renderer"
import type { CacheRead } from "../store/Store"
import { SessionIdentity } from "../Session"
import type { AnyRouteQuery } from "../query/RouteQuery"
import { appServices } from "../effect/services"
import { InvalidRoutes, NavigationAborted, ResourceWithoutOwner, RouteNotFound } from "../errors"
import { changesFragment, Navigation } from "../Navigation"
import { CurrentTree, flatten, rootsOf, selectRoute, sharedIntents, sharedRouteIds } from "../route/Route"
import { address } from "./reads/Addresses"
import { linkState } from "./screen/LinkStates"
import * as Screens from "./screen/Screens"
import * as ScreenNames from "./screen/ScreenNames"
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
import * as KeysShown from "./resources/KeysShown"
import * as ExpiredKeys from "./resources/ExpiredKeys"
import * as Actions from "./actions/Actions"
import * as Optimism from "./actions/Optimism"
import * as PendingChanges from "./actions/PendingChanges"
import * as Availability from "./reads/Availability"
import * as Hydration from "./firstscreen/Hydration"
import * as Navigations from "./navigation/Navigations"
import * as FirstScreen from "./firstscreen/FirstScreen"
import * as Sessions from "./session/Sessions"
import * as Config from "./Config"
import * as JournalWriter from "../journal/Writer"
import { RouterInspector } from "../inspector/Inspector"
import type { OptimisticOverlayInfo, RouteLevelInfo, RouterInspectionSnapshot } from "../inspector/Inspector"
import { RouterChaos } from "../inspector/Chaos"
import { diffStates } from "../inspector/StateDiff"
import * as Json from "../journal/Json"
import { layoutsOf } from "./screen/State"
import { pageOf } from "./screen/Parts"
import type { LevelRead } from "./reads/Shapes"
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
  & Pick<R, "firstScreen" | "store" | "snapshot" | "tree" | "reload" | "retryResource" | "navigate" | "back" | "forward" | "urlAt" | "subscribe" | "link" | "servicesOf" | "services">
  & Pick<Engine<R>, "readResource">

/** Internal SSR entry point. The request owns the prepared guards and their scope. */
export const makeInitial = <Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  options: RouterOptions<Rt, Services, Reads, Layouts>,
  given: ReadonlyMap<MountedRoute, Context.Context<never>>,
): Effect.Effect<InitialRouter<RouterOf<Rt, Services, Reads, Layouts>>, InvalidRoutes, Platform | Reads> => Effect.map(makeEngine(options, Effect.context<Reads>(), Option.some(given)), ({ router, readResource }) => ({
  readResource,
  firstScreen: router.firstScreen,
  store: router.store,
  snapshot: router.snapshot,
  tree: router.tree,
  reload: router.reload,
  retryResource: router.retryResource,
  navigate: router.navigate,
  back: router.back,
  forward: router.forward,
  urlAt: router.urlAt,
  subscribe: router.subscribe,
  link: router.link,
  servicesOf: router.servicesOf,
  services: router.services,
}))

interface Engine<R> {
  readonly router: R
  readonly readResource: (
    part: { readonly routeId: string; readonly params: object }, url: URL, name: string, query: AnyRouteQuery,
  ) => Effect.Effect<CacheRead, LoadErrorData>
}

const makeEngine = Effect.fn("Router.make")(function*<Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute, R>(
  options: RouterOptions<Rt, Services, Reads, Layouts>,
  context: Effect.Effect<Context.Context<R>, never, R>,
  initialGuards: Option.Option<ReadonlyMap<MountedRoute, Context.Context<never>>> = Option.none(),
): Effect.fn.Return<Engine<RouterOf<Rt, Services, Reads, Layouts>>, InvalidRoutes, Platform | R> {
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
  const initialUrl = backend.currentUrl()
  /** Whether an address is the router's: of this origin, and of one of its routes. */
  const claims = (url: URL) => url.origin === initialUrl.origin && Option.isSome(selectRoute(routes, url.pathname))
  // The engine's own services, built once for this router and only here: every piece
  // reads the same state, and nothing outside the package can provide another.
  const engine = yield* Layer.build(Layer.mergeAll(Owners.layer, Availability.layer, EntryRetention.layer).pipe(
    Layer.provideMerge(Screens.layer(routes, initialUrl)),
    Layer.provideMerge(Layer.mergeAll(
      ScreenNames.layer,
      Generations.layer(yield* session.current),
      Shipped.layer,
      ResourceReads.layer,
      PendingChanges.layer,
      Operations.layer,
      Config.layer({
        routes,
        initialUrl,
        claims,
        delivers: options.resources !== false,
        initialGuards,
        onResourceStarted: Option.fromUndefinedOr(options.onResourceStarted),
        onScreenReads: Option.fromUndefinedOr(options.onScreenReads),
      }),
    )),
    Layer.provideMerge(JournalWriter.layer),
    Layer.provideMerge(Branches.registryLayer),
  ))
  const { identity } = Context.get(engine, Generations.Lifetimes)
  yield* Effect.when(store.rotate(MutableRef.get(identity)), Effect.succeed(MutableRef.get(identity) !== ""))
  // The app's services: what every route of the tree needs but what their guards give.
  // Without this fiber's Scope and span: a load, a guard or an action runs with its own.
  // Its tree too: what a guard's redirect to a route finds its address in.
  const services = Context.add(appServices(yield* context), CurrentTree, Option.some<RouteTree>(options.routes))

  // The one generic part: guards run with the app's services, and loads with what
  // they gave. Built here, with this router's branches; every other piece sees them
  // through `Guarding` and `KeyReads`, apart from the app's services.
  const branches = yield* Branches.make(services).pipe(Effect.provide(engine))
  const pieces = yield* Layer.build(Navigations.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(ExpiredKeys.layer, Optimism.layer, Runs.layer)),
    Layer.provideMerge(Following.layer),
    Layer.provideMerge(KeysShown.layer),
    Layer.provideMerge(Refresh.layer),
    Layer.provideMerge(Resources.layer),
    Layer.provideMerge(Loads.layer),
    Layer.provideMerge(Branches.guarding(branches)),
    Layer.provideMerge(Layer.succeedContext(engine)),
  ))
  const screens = Context.get(pieces, Screens.ScreenState)
  const { drawers, ref, now } = screens
  const operations = Context.get(pieces, Operations.NavigationOperations)
  const { fork } = operations
  const { liveOwner } = Context.get(pieces, Owners.Owners)
  const { resourceRead } = Context.get(pieces, ResourceReads.ResourceReading)
  const loads = Context.get(pieces, Loads.KeyReads)
  const resources = Context.get(pieces, Resources.ScreenResources)
  const navigations = Context.get(pieces, Navigations.RouterNavigations)
  const { firstRedirect } = navigations

  // Actions run with what their branch's guards gave: typed by the tree.
  // A server's initial render runs no actions, so skip building action machinery there.
  const actions = Option.isSome(initialGuards)
    ? Option.none()
    : Option.some(yield* Actions.make({
      tree: options.routes, guardBranch: branches.guardBranch,
    }).pipe(Effect.provide(pieces)))

  // The first screen of the document is numbered before anything can be heard: a
  // navigation the history hands over while the server's answers are still being
  // decoded (a click) is newer than it, and the first never takes the screen after it.
  const { decide, navigateBackend, navigateFragment } = navigations
  const firstId = navigations.nextNavigation()
  yield* backend.listen({
    acts: (url, formData, _key, source) =>
      Option.match(actions, {
        onNone: () => false,
        onSome: ({ hasAction, submit, runAction_ }) => {
          const claimed = Option.filter(intentOf(formData), (intent) => hasAction(url, intent))
          // Several at once, and none stops a navigation or another action.
          for (const intent of Option.toArray(claimed)) runAction_(Effect.ignore(submit(url, intent, formData, source)))
          return Option.isSome(claimed)
        },
      }),
    claims,
    decide,
    // Whoever waits for it is told: one nobody waits for is told to nobody.
    dropped: (request) => {
      fork(operations.abortAttempt(request.info, address(request.url)))
    },
  })

  if (options.hydrate !== undefined) {
    yield* Hydration.make(Option.some(options.hydrate)).pipe(Effect.provide(pieces))
  }
  const firstDrawn = yield* FirstScreen.make(firstId).pipe(Effect.provide(pieces))
  yield* Sessions.make().pipe(Effect.provide(pieces))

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

  // The states an inspector may ask for again, each with the last event written before
  // it: kept only while one is attached.
  const inspector = yield* RouterInspector
  const chaos = yield* RouterChaos
  const writer = Context.get(pieces, JournalWriter.JournalWriter)
  const pendingChanges = Context.get(engine, PendingChanges.PendingChanges)
  const frames: Array<{ readonly seq: number; readonly state: State }> = []
  const keepFrame = (state: State) => {
    frames.push({ seq: writer.last(), state })
    if (frames.length > 500) frames.splice(0, frames.length - 500)
  }
  if (inspector.enabled) {
    keepFrame(now())
    drawers.set(keepFrame, false)
  }
  const rawStateAt = (seq: number) =>
    Option.orElse(
      Arr.findLast(frames, (frame) => frame.seq <= seq),
      () => Arr.head(frames),
    ).pipe(Option.map((frame) => frame.state))
  const stateAt = (seq: number) => Option.map(rawStateAt(seq), typed)
  const diffAt = (fromSeq: number, toSeq: number) => {
    const before = Option.getOrUndefined(rawStateAt(fromSeq))
    const after = Option.getOrUndefined(rawStateAt(toSeq))
    return before !== undefined && after !== undefined ? diffStates(before, after) : []
  }

  const serviceKeysOf = (ctx: Context.Context<never>): ReadonlyArray<string> => {
    const keys: Array<string> = []
    for (const key of ctx.mapUnsafe.keys()) {
      if (typeof key === "string" && !key.startsWith("effect/") && !key.startsWith("effect-router/")) keys.push(key)
    }
    return keys.sort()
  }

  const inspect: Effect.Effect<RouterInspectionSnapshot> = Effect.gen(function*() {
    const current = now().screen
    const levels: Array<RouteLevelInfo> = []
    for (const layout of layoutsOf(current)) {
      const owner = liveOwner(layout)
      const guarded = Option.exists(owner, (o) => o.found.route.guards.length > 0)
      const ctx = Option.map(owner, (o): Context.Context<never> => branches.servicesFor(o.found))
      levels.push({
        routeId: layout.routeId,
        kind: "layout",
        key: layout.key,
        guarded,
        serviceKeys: Option.match(ctx, { onNone: () => [], onSome: serviceKeysOf }),
      })
    }
    const page = pageOf(current)
    if (Option.isSome(page)) {
      const owner = liveOwner(page.value)
      const guarded = Option.exists(owner, (o) => o.found.route.guards.length > 0)
      const ctx = Option.map(owner, (o): Context.Context<never> => branches.servicesFor(o.found))
      levels.push({
        routeId: page.value.routeId,
        kind: "page",
        key: page.value.key,
        guarded,
        serviceKeys: Option.match(ctx, { onNone: () => [], onSome: serviceKeysOf }),
      })
    }
    const cache = yield* store.ports.cache.inspect ?? Effect.succeed([])
    const overlaysMap = yield* Ref.get(pendingChanges.state.overlays)
    const optimistic: Array<OptimisticOverlayInfo> = []
    for (const [key, overlay] of overlaysMap) {
      const base = Option.getOrUndefined(Json.encode(Option.none(), overlay.base))
      const shown = Option.getOrUndefined(Json.encode(Option.none(), overlay.shown))
      optimistic.push({
        key,
        epoch: overlay.epoch,
        depth: overlay.changes.length,
        runs: overlay.changes.map((c) => ({ id: c.id, kept: c.kept })),
        ...(base !== undefined ? { base } : {}),
        ...(shown !== undefined ? { shown } : {}),
      })
    }
    const held = yield* chaos.held
    const rules = yield* chaos.rules
    const routeEntries = flatten(routes).map((r) => ({ id: r.id, path: r.path }))
    return {
      href: current.href,
      screen: current._tag,
      levels,
      routes: routeEntries,
      cache: [...cache],
      optimistic,
      held: [...held],
      rules: [...rules],
    }
  })

  const parseUrl = Option.liftThrowable((raw: string) => new URL(raw, backend.currentUrl()))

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
      const url = yield* Effect.fromOption(parseUrl(raw), () => new NavigationAborted({ href: raw }))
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
    urlAt: backend.urlAt,
    reload: Effect.sync(() => backend.reload({})),
    retryResource: resources.retryResource,
    servicesOf: (part) => Option.map(liveOwner(part), (owner): Context.Context<never> => branches.servicesFor(owner.found)),
    services,
    link: linkState(backend.currentUrl),
    submit: Effect.fnUntraced(function*(raw, formData, source = null) {
      const url = yield* Effect.fromOption(parseUrl(raw), () => new RouteNotFound({ href: raw }))
      const intent = yield* Effect.fromOption(intentOf(formData), () => new RouteNotFound({ href: address(url) }))
      const { submit } = yield* Effect.fromOption(actions, () => new RouteNotFound({ href: address(url) }))
      return yield* submit(url, intent, formData, source)
    }),
    act: Effect.fnUntraced(function*(route, intent, raw, fields = {}) {
      // What the action of this route and name gives, and fails with.
      const url = yield* Effect.fromOption(parseUrl(raw), () => new RouteNotFound({ href: raw }))
      const { act } = yield* Effect.fromOption(actions, () => new RouteNotFound({ href: address(url) }))
      return yield* act(url, intent, formOf(intent, fields), route)
    }),
    store,
    firstScreen: Deferred.await(firstDrawn),
    redirected: () => Option.getOrNull(MutableRef.get(firstRedirect)),
    forScreen: screens.forScreen,
    stateAt,
  }
  // A tool that inspects the router (devtools) gets its handle while it lasts.
  yield* Effect.when(
    inspector.attach({
      invalidate: (keys) => Effect.asVoid(store.ports.cache.expire(keys)),
      navigate: (href) => Effect.ignore(router.navigate(href)),
      back: router.back,
      forward: router.forward,
      reload: router.reload,
      inspect,
      simulateInvalidate: (keys) => store.ports.cache.dependentsOf?.(keys) ?? Effect.succeed([...keys]),
      diffAt,
      chaos,
    }).pipe(Effect.provideService(Scope.Scope, scope)),
    Effect.succeed(inspector.enabled),
  )
  const readResource: Engine<typeof router>["readResource"] = (part, url, name, query) =>
    Option.match(Option.filter(liveOwner(part), (owner) => owner.found.route.id === part.routeId), {
      onNone: () => Effect.die(new ResourceWithoutOwner({ routeId: part.routeId, name })),
      onSome: ({ found }) => Effect.flatMap(resourceRead(found, url, name, query), (read) => loads.readKey(read, Option.exists(store.peek(read.key), (held) => held.stale))),
    })
  return { router, readResource }
})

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
