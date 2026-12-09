import { Boolean as Bool, Clock, Effect, Fiber, FiberSet, Option, Result, Scope } from "effect"
import { constFalse, constTrue } from "effect/Function"
import { Navigation } from "../../navigation/Navigation"
import type { ScreenId } from "../Ids"
import type { MountedRoute, Resource } from "../Route"
import { boundResource, isRouteQuery } from "../RouteQuery"
import { holdsRedacted } from "../redacted"
import { fromPorts } from "../Store"
import { remainingAt } from "../Store"
import type { CacheRead, Lifetime } from "../Store"
import type { Retained } from "./EntryRetention"
import { address, dataKeyOf } from "./Addresses"
import { keepShown, reportDrawFailure } from "./Background"
import { resourceAnswer } from "./Failures"
import type { Generation } from "./Generations"
import type { Owner } from "./Owners"
import { isFresh, isScreen, pageOf, partAt, shownAs, withPart } from "./Parts"
import { bindingPlan, sameRead } from "./ResourceBindings"
import type { Binding } from "./ResourceBindings"
import type { ResourceRead } from "./ResourceReads"
import type { Changed } from "./Screens"
import { Arrival } from "./Shipped"
import { settled, settleWhen } from "../Settled"
import { layoutsOf } from "./State"
import type { Found, LayoutScreen, LoadErrorData, Part, ReadyData, ResourceShown, State } from "./State"
import { drawnThenRetained } from "./Refresh"
import * as RefreshReads from "./RefreshReads"

/** The loads of a navigation's resources started before it commits, by key. */
export interface Started {
  readonly loads: Map<string, Fiber.Fiber<CacheRead, LoadErrorData>>
  readonly keys: Set<string>
  readonly received: (key: string) => void
  /** What the history entry kept of its resources, by key: drawn, stale, until they load. */
  readonly kept: ReadonlyMap<string, unknown>
}

/** What the history entry kept of a resource's key, as memory would hold it: stale,
 * drawn until its load ends. */
const keptOf = (early: Started, key: string) =>
  Option.map(Option.fromUndefinedOr(early.kept.get(key)), (data) => ({ data, stale: true, lifetime: { freshFor: 0, usableFor: null } satisfies Lifetime }))

/** Whether a server may ship a resource: a query, and none whose schemas hold a secret. */
export const shippable = (resource: Resource) =>
  Option.exists(Option.liftPredicate(resource, isRouteQuery), ({ source: { definition } }) =>
    ![definition.args, definition.success, definition.error].some(holdsRedacted))

/** A screen's resources: bound to the match that mounts them, started as soon as their
 * data is here, delivered to the part of the screen that still shows them, and bound
 * again when that data changes. */
export const make = Effect.fnUntraced(function*(deps: {
  /** Whether a screen's resources are delivered to it: not on a server's render. */
  readonly delivers: boolean
  readonly onResourceStarted: ((key: string, answer: Fiber.Fiber<CacheRead, LoadErrorData>) => void) | undefined
  /** Where the work behind the screen on display runs: interrupted when another takes its place. */
  readonly screenFibers: FiberSet.FiberSet<unknown, unknown>
  readonly now: () => State
  readonly modify: <A>(change: (state: State) => Changed<A>, afterDraw?: (result: A) => Effect.Effect<void>) => Effect.Effect<A>
  readonly publishWith: (change: (state: State) => Option.Option<Partial<State>>) => Effect.Effect<void>
  readonly generation: () => Generation
  readonly mounted: WeakMap<object, Owner>
  readonly liveOwner: (part: { readonly params: object }) => Option.Option<Owner>
  readonly readKey: (read: ResourceRead, force: boolean) => Effect.Effect<CacheRead, LoadErrorData>
  readonly read: (found: Found, url: URL, formData: Option.Option<FormData>, force: boolean) => Effect.Effect<CacheRead, LoadErrorData>
  readonly resourceRead: (owner: Found, url: URL, name: string, resource: Resource, retained?: Set<string>) => Effect.Effect<ResourceRead>
  /** Whether a server's render is still sending the key: whoever would load it waits instead. */
  readonly isReserved: (key: string, query: string) => boolean
  /** What a server's render answered a key with for the first screen, when no cache keeps it. */
  readonly onceOf: (key: string, asked: ResourceRead["asked"]) => Option.Option<{ readonly value: unknown; readonly storable: boolean; readonly lifetime: Lifetime; readonly at: number }>
  readonly awaitShipped: (key: string, asked: ResourceRead["asked"], routeId: Found["route"]["id"]) => Effect.Effect<Arrival>
  readonly persistData: (found: Found, url: URL, screenId: ScreenId, key: string, answer: Retained) => Effect.Effect<void>
  readonly persistResource: (route: MountedRoute, href: string, screenId: ScreenId, read: ResourceRead, name: string, answer: Retained) => Effect.Effect<void>
  /** What a screen about to be drawn shows of a key's data, with the optimistic
   * changes still pending over it. */
  readonly shownOver: (key: string, data: unknown) => Effect.Effect<unknown>
  /** A load reached the key: the changes shown over it are over. */
  readonly arrived: (key: string) => Effect.Effect<void>
}) {
  const newRefresh = yield* RefreshReads.make
  const backend = yield* Navigation
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  const clock = yield* Clock.Clock
  const { delivers, screenFibers, now, modify, publishWith, generation, mounted, liveOwner, readKey, read, resourceRead, isReserved, awaitShipped, persistData, persistResource } = deps
  // Resource bindings belong to the match that will be mounted. Preparing a
  // concurrent navigation must never change the bindings of the visible screen.
  const mountOwner = (found: Found): Owner => {
    const owner: Owner = { found, generation: generation(), resources: new Map() }
    mounted.set(found.params, owner)
    return owner
  }

  /** A route's resources, started as soon as its data is here: beside whatever
   * else the commit waits for (a slow layout), not after it. Only into the store:
   * the screen it commits reads them there, joining a load under way, and one the
   * navigation never commits stays there for whoever reads it next; one that may not
   * be kept (`no-store`) is handed to that screen only. Not for what the store holds
   * or what a server's render reserved; on a server (no `resources`), only what it
   * may ship. */
  const startResources = (at: Found, url: URL, data: unknown, into: Started) =>
    Effect.forEach(
      Object.entries(at.route.resourcesOf({ data, params: at.params, search: at.search }))
        .filter(([, resource]) => delivers || shippable(resource)),
      ([name, resource]) =>
        settled(Effect.gen(function*() {
          const read = yield* resourceRead(at, url, name, resource, into.keys)
          yield* settleWhen(Option.isSome(read.keyError), () => Effect.void)
          // On a server (no `resources`) it starts even when the store holds it: its
          // answer, and the time it has left, are what the render ships.
          const held = isReserved(read.key, read.asked.source.definition.name) || into.loads.has(read.key) ||
            Option.isSome(onceHeld(read)) ||
            (delivers && Option.isSome(store.peek(read.key)))
          yield* Effect.when(
            Effect.gen(function*() {
              // What a server finds stale it loads again: never ships it as it is.
              const load = readKey(read, !delivers && Option.exists(store.peek(read.key), (held) => held.stale))
              const fiber = yield* Effect.forkIn(Effect.tap(load, () => Effect.sync(() => into.received(read.key))), scope)
              into.loads.set(read.key, fiber)
              deps.onResourceStarted?.(read.key, fiber)
            }),
            Effect.succeed(!held),
          )
        })),
      { discard: true },
    )


  /** What the render answered a resource with, held as memory would hold it fresh:
   * drawn at once, and not loaded again. */
  // Only an entry its response let be kept: a `no-store` answer was for the level
  // that asked for it, and a resource of its key asks for itself.
  const onceHeld = (read: ResourceRead) =>
    Option.map(Option.filter(deps.onceOf(read.key, read.asked), (once) => once.storable), (once) => {
      const lifetime = remainingAt(once.lifetime, once.at, clock.currentTimeMillisUnsafe())
      return { data: once.value, stale: lifetime.freshFor === 0, lifetime }
    })

  /** A level's resources, bound to the match that will be mounted: what each shows
   * now (what memory holds is Ready at once, so Back finds it as it was; the rest
   * Loading), and the loads of those it does not hold fresh. One started for this
   * screen is its answer, however briefly it stays fresh. */
  const bindResources = Effect.fnUntraced(function*(found: Found, url: URL, data: unknown, page: Option.Option<ScreenId>, early: Started) {
    const owner = mountOwner(found)
    const bound = yield* Effect.forEach(
      Object.entries(found.route.resourcesOf({ data, params: found.params, search: found.search })),
      ([name, resource]) =>
        Effect.map(resourceRead(found, url, name, resource, early.keys), (read) => {
          owner.resources.set(name, read)
          const at = clock.currentTimeMillisUnsafe()
          const held = Option.flatMap(Option.liftPredicate(read, (read) => Option.isNone(read.keyError)), (read) =>
            Option.orElse(store.peek(read.key), () => Option.orElse(onceHeld(read), () => keptOf(early, read.key))))
          return { name, read, at, held }
        }),
    )
    const loads = bound.filter(({ held }) => !isFresh(held)).map(({ name, read, held }) =>
      loadResource({ found, url, page, name, read }, Option.isSome(held) && !early.loads.has(read.key), Option.fromUndefinedOr(early.loads.get(read.key))))
    return {
      bound,
      resources: Object.fromEntries(bound.map(({ name, read, held }) => [name, boundResource(read.asked, shownAs(held))])),
      loads: Bool.match(delivers, { onTrue: () => loads, onFalse: () => [] }),
    }
  })

  /** The screen of a route whose data is here, and what starts once it is drawn. */
  const readyScreen = Effect.fn("Router.readyScreen")(function*(found: Found, url: URL, given: {
    readonly data: unknown
    readonly layouts: ReadonlyArray<LayoutScreen>
    /** False for a no-store response: nothing of it goes to the history entry. */
    readonly storable: boolean
    /** The time its answer had left as it was read, at `at`: what the history entry keeps with it. */
    readonly lifetime: Lifetime
    readonly at: number
    /** A new screen's id, or the id of the screen it updates in place. */
    readonly screenId: ScreenId
    /** Its resources' loads, started as soon as its data was here. */
    readonly early: Started
  }) {
    const { data: loaded, layouts, storable, lifetime, at, screenId, early } = given
    const key = dataKeyOf(found, url)
    const href = address(url)
    // Drawn with the changes still pending over it: never the base first.
    const data = yield* deps.shownOver(key, loaded)
    const { bound, resources, loads } = yield* bindResources(found, url, data, Option.some(screenId), early)
    const screen: ReadyData = {
      _tag: "Ready",
      screenId,
      key,
      href,
      routeId: found.route.id,
      params: found.params,
      search: found.search,
      data,
      layouts,
      resources,
    }
    // What the entry kept is there already, with its own time: only what memory held goes to it.
    const held = bound.filter(({ read }) => !early.kept.has(read.key))
      .flatMap(({ name, read, held, at }) => Option.toArray(held).map((held) => ({ name, read, held, at })))
    // Started once the screen is drawn, for that screen only: another screen
    // interrupts the waiting, never the load, whose result stays in the cache.
    const persistHeld = Effect.andThen(
      persistData(found, url, screenId, key, { data: loaded, storable, lifetime, at }),
      Effect.when(
        Effect.forEach(held, ({ name, read, held, at }) =>
          persistResource(found.route, href, screenId, read, name, { data: held.data, storable: true, lifetime: held.lifetime, at }), { discard: true }),
        Effect.succeed(storable),
      ),
    )
    const load = Effect.forEach(loads, (job) => FiberSet.run(screenFibers, job), { discard: true })
    return { screen, start: Effect.andThen(persistHeld, load) }
  })

  /** The binding that requested a value owns its delivery, including no-store
   * responses and failures, which have no Store notification. */
  const loadResource: (
    binding: Binding,
    force: boolean,
    // Its load, if one was started before the screen committed: its answer is this one's.
    early: Option.Option<Fiber.Fiber<CacheRead, LoadErrorData>>,
    refresh?: RefreshReads.RefreshRead,
  ) => Effect.Effect<void> = Effect.fn("Router.loadResource")(function*(binding, force, early, refreshing) {
    const { found, url, page, name, read } = binding
    const refresh = Option.fromUndefinedOr(refreshing)
    const bound = () => !Option.exists(refresh, (refresh) => !refresh.current(read.key)) &&
      sameRead(mounted.get(found.params)?.resources.get(name), read) && Option.isSome(partAt(now().screen, found, page))
    yield* settled(Effect.gen(function*() {
      yield* settleWhen(!bound(), () => Effect.void)
      const deliver = (value: ResourceShown) =>
        publishWith(({ screen }) =>
          Option.map(
            Option.flatMap(Option.liftPredicate(screen, bound), (screen) =>
              withPart(screen, found, page, (part) => ({ ...part, resources: { ...part.resources, [name]: boundResource(read.asked, value) } }))),
            (screen) => ({ screen }),
          )
        )
      /** Its answer: the load started for it, or its own read. One that did not come
       * from the network is loaded again behind what it shows, unless a server just sent it. */
      const answered = (again: boolean) =>
        Effect.flatMap(
          Effect.result(Option.match(Option.filter(early, () => !force), {
            onSome: (early) => resourceAnswer(Fiber.join(early), found.route.id, read.asked.source.definition),
            onNone: () => Option.match(refresh, {
              onSome: (refresh) => resourceAnswer(refresh.read(read.key, readKey(read, force)), found.route.id, read.asked.source.definition),
              onNone: () => readKey(read, force),
            }),
          })),
          Result.match({
            onFailure: (error) => deliver({ _tag: "Failed", error }),
            onSuccess: (answer) =>
              Effect.gen(function*() {
                yield* drawnThenRetained(answer, deliver({ _tag: "Ready", value: answer.data }),
                  Effect.forEach(Option.toArray(Option.filter(page, () => bound())),
                    (screenId) => persistResource(found.route, address(url), screenId, read, name, answer), { discard: true }))
                yield* Effect.when(
                  Effect.suspend(() => loadResource(binding, true, Option.none())),
                  Effect.succeed(again && answer.source !== "network" && !force),
                )
              }),
          }),
        )
      yield* Option.match(read.keyError, {
        onNone: () => Effect.void,
        onSome: (error) => settleWhen(true, () => deliver({ _tag: "Failed", error })),
      })
      const shipped = yield* awaitShipped(read.key, read.asked, found.route.id)
      yield* settleWhen(!bound(), () => Effect.void)
      yield* Arrival.match(shipped, {
        Failed: ({ error }) => deliver({ _tag: "Failed", error }),
        Missing: () => answered(true),
        // Its invalidation schedules a single refresh for all bindings of this key.
        Expired: () => Effect.void,
        Adopted: () => answered(false),
        // Drawn as it came, and kept in the entry as a read's answer would be.
        Delivered: ({ value, lifetime, at }) => Bool.match(remainingAt(lifetime, at, clock.currentTimeMillisUnsafe()).usableFor === 0, {
          onTrue: () => answered(true),
          onFalse: () => Effect.andThen(deliver({ _tag: "Ready", value }), Effect.forEach(Option.toArray(Option.filter(page, () => bound())),
            (screenId) => persistResource(found.route, address(url), screenId, read, name, { data: value, storable: true, lifetime, at }),
            { discard: true })),
        }),
      })
    }))
  })

  // Cache notifications and direct reads can both rebind a resource while its page is
  // being refreshed. Bind those jobs to the same request as the page.
  const refreshes = new Set<{ readonly parts: ReadonlySet<object>; readonly read: RefreshReads.RefreshRead; readonly force: boolean }>()
  const duringRefresh = (parts: ReadonlySet<object>, read: RefreshReads.RefreshRead, force: boolean, includes: (key: string) => boolean) => {
    const refresh = { parts, read, force }
    return Effect.acquireRelease(
      Effect.sync(() => {
        for (const earlier of refreshes) earlier.read.supersede(includes)
        refreshes.add(refresh)
      }),
      () => Effect.sync(() => { refreshes.delete(refresh) }),
    )
  }
  const rebound = (binding: Binding, force: boolean) => {
    const refresh = [...refreshes].findLast((one) => one.parts.has(binding.found.params))
    return loadResource(binding, force || Boolean(refresh?.force), Option.none(), refresh?.read)
  }
  const planBindings = bindingPlan({
    store, resourceRead, load: Bool.match(delivers, { onTrue: () => rebound, onFalse: () => undefined }),
  })

  const startJobs = (jobs: ReadonlyArray<Effect.Effect<void>>) =>
    Effect.forEach(jobs, (job) => FiberSet.run(screenFibers, job), { discard: true })

  // No-store reads have no Store version. Their receipts order asynchronous
  // preparations for a mounted part, including a newer answer equal to its old data.
  const latestRead = new WeakMap<object, object>()
  const reconcileResources = Effect.fn("Router.reconcileResources")(function*(part: Part, url: URL, page: Option.Option<ScreenId>,
    data: unknown, force: (key: string) => boolean, currentRead: () => boolean = constTrue) {
    for (const owner of Option.toArray(liveOwner(part))) {
      const binding = yield* planBindings(owner, url, page, data, force)
      yield* modify(({ screen }): Changed<ReadonlyArray<Effect.Effect<void>>> => {
        // The part as it is now, while it is still the one this read was for.
        const current = Option.filter(partAt(screen, owner.found, page), (current) =>
          currentRead() && mounted.get(current.params) === owner && Object.is(current.data, part.data))
        return Option.match(current, {
          onNone: (): Changed<ReadonlyArray<Effect.Effect<void>>> => [[], Option.none()],
          onSome: (current) => {
            const next = binding.apply(current)
            const unchanged = Object.is(current.data, data) && current.resources === next.resources
            return [next.jobs, Option.map(Option.flatMap(Option.liftPredicate(screen, () => !unchanged),
              (screen) => withPart(screen, owner.found, page, (part) => ({ ...part, data, resources: next.resources }))),
              (screen) => ({ screen }))]
          },
        })
      }, startJobs)
    }
  }, Effect.scoped)

  /** Retry just the mounted bindings for this resource key. The jobs belong to
   * their screen and use the store's shared fetch even across layouts. */
  const loadBindings = Effect.fnUntraced(function*(includes: (key: string) => boolean, force: boolean, refresh: RefreshReads.RefreshRead) {
    const screen = now().screen
    const url = new URL(screen.href, backend.currentUrl())
    // On a server (no `resources`) nothing is mounted to load again.
    const collect = (part: Part, page: Option.Option<ScreenId>): ReadonlyArray<Binding> =>
      Option.toArray(liveOwner(part)).flatMap((owner) =>
        Array.from(owner.resources)
          .filter(([, read]) => delivers && includes(read.key))
          .map(([name, read]) => ({ found: owner.found, url, page, name, read })))
    const bindings = [
      ...layoutsOf(screen).flatMap((layout) => collect(layout, Option.none())),
      ...Option.toArray(pageOf(screen)).flatMap((page) => collect(page, Option.some(page.screenId))),
    ]
    yield* startJobs(bindings.map((binding) => loadResource(binding, force, Option.none(), refresh)))
  })

  const retryResource = Effect.fn("Router.retryResource")(function*(key: string) {
    yield* loadBindings((name) => name === key, true, newRefresh())
  })

  // Apply the answer before refreshing this level's resource bindings. A cache
  // notification may already have applied it, or a later write may have replaced it.
  const acceptRead = Effect.fnUntraced(function*(found: Found, url: URL, page: Option.Option<ScreenId>, answer: CacheRead) {
    const key = dataKeyOf(found, url)
    const current = () => Option.match(store.peek(key), {
      onNone: () => true,
      onSome: (held) => answer.keep && Object.is(held.data, answer.data),
    })
    for (const part of Option.toArray(Option.filter(partAt(now().screen, found, page), current))) {
      const receipt = {}
      latestRead.set(part.params, receipt)
      const data = yield* deps.shownOver(key, answer.data)
      yield* Effect.when(
        reconcileResources(part, url, page, data, constFalse, () => latestRead.get(part.params) === receipt && current()),
        Effect.sync(() => !Object.is(part.data, data)),
      )
    }
  })

  /** Loads a screen's data again behind it, in the router's scope. */
  const revalidate = (found: Found, url: URL, screenId: ScreenId) =>
    read(found, url, Option.none(), true).pipe(
      // Drawn as it arrives; the entry's snapshot follows (a no-store one goes first).
      Effect.tap((answer) => drawnThenRetained(answer,
        Effect.andThen(Effect.andThen(deps.arrived(dataKeyOf(found, url)), acceptRead(found, url, Option.some(screenId), answer)),
          Effect.asVoid(publishWith(({ screen }) => Option.map(Option.liftPredicate(screen, isScreen(screenId)), () => ({ source: "network" as const }))))),
        persistData(found, url, screenId, dataKeyOf(found, url), answer))),
      keepShown,
      Effect.catchCause(reportDrawFailure),
      Effect.forkIn(generation().scope),
    )

  /** A part's data replaced in place, its resources bound again from it: if the part
   * still shows what it showed when asked. */
  const redraw = (part: Part, url: URL, page: Option.Option<ScreenId>, data: unknown) => reconcileResources(part, url, page, data, constFalse)

  return { startResources, bindResources, readyScreen, planBindings, startJobs, retryResource, refreshResources: loadBindings, duringRefresh, acceptRead, revalidate, redraw, shownOver: deps.shownOver }
})

export type Resources = Effect.Success<ReturnType<typeof make>>
