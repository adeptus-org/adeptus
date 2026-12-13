import { Boolean as Bool, Clock, Context, Effect, Layer, Fiber, FiberSet, Match, Option, Result, Scope } from "effect"
import { constFalse, constTrue } from "effect/Function"
import { Navigation } from "../../Navigation"
import * as RouterTiming from "../../inspector/RouterTiming"
import type { DataKey, ScreenId } from "../../Ids"
import type { Resource } from "../../route/Route"
import { allowsNoStore, boundResource, isRouteQuery, readsOnServer } from "../../query/RouteQuery"
import { holdsRedacted } from "../../redacted"
import { fromPorts } from "../../store/Store"
import { remainingAt, spent } from "../../store/Store"
import type { CacheRead, Lifetime } from "../../store/Store"
import { address, dataKeyOf } from "../reads/Addresses"
import { keepShown, reportDrawFailure } from "../Background"
import { resourceAnswer } from "../screen/Failures"
import type { Owner } from "../session/Owners"
import { isFresh, isScreen, loadedAgain, pageOf, partAt, shownAs, showsReady, withPart } from "../screen/Parts"
import { bindingPlan, sameRead } from "./ResourceBindings"
import type { Binding } from "./ResourceBindings"
import type { ResourceRead } from "./ResourceReads"
import type { Changed } from "../screen/Screens"
import { Arrival, missing } from "../firstscreen/Arrival"
import { layoutsOf } from "../screen/State"
import type { Found, LayoutScreen, LoadErrorData, Part, ReadyData, ResourceShown } from "../screen/State"
import * as RefreshReads from "./RefreshReads"
import * as Refreshes from "./Refreshes"

import { EngineConfig } from "../Config"
import { ScreenState } from "../screen/Screens"
import { Lifetimes } from "../session/Generations"
import { Owners } from "../session/Owners"
import { KeyReads } from "../reads/Loads"
import { ResourceReading } from "./ResourceReads"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { drawnThenRetained, EntryHistory } from "../history/EntryRetention"
import { PendingChanges } from "../actions/PendingChanges"
/** The loads of a navigation's resources started before it commits, by key. */
export interface Started {
  /** The document's initial readers share even a fallback that the cache cannot keep. */
  readonly initialReads: Option.Option<RefreshReads.RefreshRead>
  readonly loads: Map<DataKey, Fiber.Fiber<CacheRead, LoadErrorData>>
  readonly revalidations: ReadonlyMap<DataKey, RefreshReads.RefreshRead>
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
  Option.exists(Option.liftPredicate(resource, isRouteQuery), query => {
    const { args, success, error } = query.source.definition
    return readsOnServer(query) && ![args, success, error].some(holdsRedacted)
  })

/** A screen's resources: bound to the match that mounts them, started as soon as their
 * data is here, delivered to the part of the screen that still shows them, and bound
 * again when that data changes. */
export const make = Effect.fnUntraced(function*() {
  const newRefresh = yield* RefreshReads.make
  const backend = yield* Navigation
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  const clock = yield* Clock.Clock
  const { delivers, onResourceStarted } = yield* EngineConfig
  const { now, modify, publishWith, screenFibers } = yield* ScreenState
  const { generation } = yield* Lifetimes
  const { mounted, liveOwner } = yield* Owners
  const { readKey, read } = yield* KeyReads
  const { resourceRead } = yield* ResourceReading
  const { isReserved, bindShipped, supersede, blocksPrevious, first: { onceOf, answersFirstRead, wasShipped } } = yield* ShippedAnswers
  const pending = (read: ResourceRead, early: Started) =>
    Option.filter(early.initialReads, () => readsOnServer(read.asked) && isReserved(read.key, read.asked.source.definition.name))
  const observer = (yield* RouterTiming.make).resources?.(now, readKey)
  const { persistData, persistResource } = yield* EntryHistory
  const { shownOver, arrived } = yield* PendingChanges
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
        Effect.gen(function*() {
          const read = yield* resourceRead(at, url, name, resource, into.keys)
          if (Option.isSome(read.keyError)) return
          // On a server (no `resources`) it starts even when the store holds it: its
          // answer, and the time it has left, are what the render ships.
          const held = Option.isSome(pending(read, into)) ||
            into.loads.has(read.key) ||
            Option.isSome(onceHeld(read)) ||
            (delivers && Option.isSome(store.peek(read.key)))
          yield* Effect.when(
            Effect.gen(function*() {
              // What a server finds stale it loads again: never ships it as it is.
              const force = !delivers && Option.exists(store.peek(read.key), (held) => held.stale)
              const load = observer ? observer.read(name, read, force, true) : readKey(read, force)
              const fiber = yield* Effect.forkIn(Effect.tap(load, () => Effect.sync(() => into.received(read.key))), scope)
              into.loads.set(read.key, fiber)
              for (const tell of Option.toArray(onResourceStarted)) tell(read.key, fiber)
            }),
            Effect.succeed(!held),
          )
        }),
      { discard: true },
    )

  /** What the render answered a resource with, held as memory would hold it fresh:
   * drawn at once, and not loaded again. */
  // Only an entry its response let be kept: a `no-store` answer was for the level
  // that asked for it, and a resource of its key asks for itself.
  const onceHeld = (read: ResourceRead) =>
    Option.map(Option.filter(onceOf(read.key, read.asked), (once) => once.storable), (once) => {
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
          const privatePending = allowsNoStore(read.asked) && Option.isSome(pending(read, early))
          const present = Option.filter(Option.orElse(store.peek(read.key), () => onceHeld(read)),
            held => !privatePending || !blocksPrevious(read.key, read.asked, held.data))
          const held = Option.filter(
            Option.orElse(present, () => Option.filter(keptOf(early, read.key), () => !privatePending)),
            () => Option.isNone(read.keyError),
          )
          for (const hit of Option.toArray(Option.filter(held, () => observer !== undefined && !early.loads.has(read.key)))) {
            const source = Match.value(present).pipe(
              Match.tag("None", () => "history" as const),
              Match.when(() => wasShipped(read.key, read.asked) || Option.isSome(onceOf(read.key, read.asked)), () => "ssr" as const),
              Match.orElse(() => "cache" as const),
            )
            observer?.held(name, read, source, hit.stale)
          }
          return { name, read, at, held, fromHistory: Option.isNone(present) && Option.isSome(held) }
        }),
    )
    const loads = bound.filter(({ read, held, fromHistory }) => !isFresh(held) &&
      (fromHistory || !Option.exists(held, ({ data }) => answersFirstRead(read.key, read.asked, data)))).map(({ name, read, held }) => {
      const started = Option.fromUndefinedOr(early.loads.get(read.key))
      const stale = Option.isSome(held) && Option.isNone(started)
      const binding = { found, url, page, name, read }
      const reserved = pending(read, early)
      const waiting = Option.map(reserved, () => {
        const bound = () => sameRead(owner.resources.get(name), read) && Option.isSome(partAt(now().screen, found, page))
        const hear = bindShipped(read.key, read.asked, found.route.id, bound)
        return observer?.stream(name, read, hear) ?? hear
      })
      return loadResource(binding, {
        wait: Option.getOrElse(waiting, () => Effect.succeed(missing)),
        force: (firstAnswer) => stale && !firstAnswer && !isFresh(store.peek(read.key)),
        started,
        refresh: Option.orElse(Option.fromUndefinedOr(early.revalidations.get(read.key)), () => early.initialReads),
      })
    })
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
    const data = yield* shownOver(key, loaded)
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
    // Skip only an answer actually drawn from history. A newer answer from
    // memory or from the document must replace the previous visit's snapshot.
    const held = bound.filter(({ fromHistory }) => !fromHistory)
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
  const loadResource: (binding: Binding, plan: {
    readonly wait: Effect.Effect<Arrival>
    readonly force: (firstAnswer: boolean) => boolean
    readonly started: Option.Option<Fiber.Fiber<CacheRead, LoadErrorData>>
    readonly refresh: Option.Option<RefreshReads.RefreshRead>
  }) => Effect.Effect<void> = Effect.fn("Router.loadResource")(function*(binding, plan) {
    const { found, url, page, name, read } = binding
    const { started, refresh } = plan
    const current = () => !Option.exists(refresh, (refresh) => !refresh.current(read.key)) &&
      sameRead(mounted.get(found.params)?.resources.get(name), read)
    const bound = () => current() && Option.isSome(partAt(now().screen, found, page))
    if (!bound()) return
    const deliver = (value: ResourceShown) =>
      publishWith(({ screen }) => {
        if (!current()) return Option.none()
        // Compare inside the publication. A store notification may have won the
        // race since the load finished. Retention still runs for this answer.
        if (value._tag === "Ready" && Option.exists(partAt(screen, found, page),
          (part) => showsReady(part.resources[name], value.value))) return Option.none()
        return Option.map(withPart(screen, found, page, (part) => ({
          ...part, resources: { ...part.resources, [name]: boundResource(read.asked, value) },
        })), (screen) => ({ screen }))
      })
    if (Option.isSome(read.keyError)) return yield* deliver({ _tag: "Failed", error: read.keyError.value })
    const shipped = yield* plan.wait
    if (!bound()) return
    // History can supply a stale placeholder while the server's resource is
    // pending. Recheck the store after adoption or a concurrent write. Explicit
    // refreshes and retries still force their read even over a fresh value.
    const firstAnswer = shipped._tag === "Adopted" && shipped.staleOnArrival === true
    const force = plan.force(firstAnswer)
    /** A stale or durable answer is drawn while it revalidates. A fresh value
     * written during the wait is already the answer to this read. */
    const answered = () =>
      Effect.flatMap(
        Effect.result(Option.match(Option.filter(started, () => !force), {
          onSome: (early) => resourceAnswer(Fiber.join(early), found.route.id, read.asked.source.definition),
          onNone: () => {
            const job = observer ? observer.read(name, read, force) : readKey(read, force)
            return Option.match(refresh, {
              onSome: (refresh) => resourceAnswer(refresh.read(read.key, job), found.route.id, read.asked.source.definition),
              onNone: () => job,
            })
          },
        })),
        Result.match({
          onFailure: (error) => deliver({ _tag: "Failed", error }),
          onSuccess: (answer) =>
            Effect.gen(function*() {
              yield* drawnThenRetained(answer, deliver({ _tag: "Ready", value: answer.data }),
                Effect.forEach(Option.toArray(Option.filter(page, () => bound())),
                  (screenId) => persistResource(found.route, address(url), screenId, read, name, answer), { discard: true }))
              yield* Effect.when(
                Effect.suspend(() => reloadResource(binding, true, Option.none())),
                Effect.succeed(!firstAnswer && loadedAgain[answer.source] && !force),
              )
            }),
        }),
      )
    yield* Arrival.match(shipped, {
      Failed: ({ error }) => deliver({ _tag: "Failed", error }),
      Missing: answered,
      // Its invalidation schedules a single refresh for all bindings of this key.
      Expired: () => Effect.void,
      Adopted: answered,
      Once: ({ value }) => Effect.andThen(
        Effect.forEach(Option.toArray(page), (screenId) => persistResource(found.route, address(url), screenId, read, name, {
          data: value, storable: false, lifetime: spent, at: clock.currentTimeMillisUnsafe(),
        }), { discard: true }),
        deliver({ _tag: "Ready", value }),
      ),
      // The cache kept nothing. Apply the same freshness policy to the
      // delivered value as to one adopted in memory.
      Delivered: ({ value, lifetime, at, staleOnArrival }) => Effect.gen(function*() {
        const remaining = remainingAt(lifetime, at, clock.currentTimeMillisUnsafe())
        if (remaining.usableFor === 0) return yield* answered()
        yield* deliver({ _tag: "Ready", value })
        yield* Effect.forEach(Option.toArray(Option.filter(page, () => bound())),
          (screenId) => persistResource(found.route, address(url), screenId, read, name, { data: value, storable: true, lifetime, at }),
          { discard: true })
        if (remaining.freshFor === 0 && !staleOnArrival && bound()) yield* answered()
      }),
    })
  })

  /** Subsequent reads never consume a first-screen answer. A forced read
   * supersedes any pending frame before the shared refresh starts. */
  const reloadResource = (binding: Binding, force: boolean, refresh: Option.Option<RefreshReads.RefreshRead>) =>
    loadResource(binding, {
      wait: Bool.match(force, {
        onTrue: () => Effect.as(supersede(binding.read.key, binding.read.asked), missing),
        onFalse: () => Effect.succeed(missing),
      }),
      force: () => force,
      started: Option.none(),
      refresh,
    })

  const refreshes = Refreshes.make()
  const duringRefresh = (parts: ReadonlySet<object>, read: RefreshReads.RefreshRead, force: boolean, includes: (key: string) => boolean) =>
    refreshes.during({ parts, read, force }, includes)
  const rebound = (binding: Binding, force: boolean) => {
    const refresh = refreshes.latestFor(binding.found.params)
    return reloadResource(binding, force || Option.exists(refresh, (one) => one.force), Option.map(refresh, (one) => one.read))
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
  const loadBindings = Effect.fnUntraced(function*(includes: (key: DataKey) => boolean, force: boolean, refresh: RefreshReads.RefreshRead) {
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
    yield* startJobs(bindings.map((binding) => reloadResource(binding, force, Option.some(refresh)).pipe(refresh.during(binding.read.key))))
  })

  const retryResource = Effect.fn("Router.retryResource")(function*(key: string) {
    const refresh = yield* newRefresh([])
    yield* loadBindings((name) => name === key, true, refresh)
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
      const data = yield* shownOver(key, answer.data)
      yield* Effect.when(
        reconcileResources(part, url, page, data, constFalse, () => latestRead.get(part.params) === receipt && current()),
        Effect.sync(() => !Object.is(part.data, data)),
      )
    }
  })

  /** Loads a screen's data again behind it, in the router's scope. */
  const revalidate = (
    found: Found,
    url: URL,
    screenId: ScreenId,
    onFailure?: (error: LoadErrorData) => Effect.Effect<void>,
    refresh?: RefreshReads.RefreshRead,
  ) => {
    const job = read(found, url, Option.none(), true)
    return (refresh?.read(dataKeyOf(found, url), job) ?? job).pipe(
      // Drawn as it arrives; the entry's snapshot follows (a no-store one goes first).
      Effect.tap((answer) => drawnThenRetained(answer,
        Effect.andThen(Effect.andThen(arrived(dataKeyOf(found, url)), acceptRead(found, url, Option.some(screenId), answer)),
          Effect.asVoid(publishWith(({ screen }) => Option.map(Option.liftPredicate(screen, isScreen(screenId)), () => ({ source: "network" as const }))))),
        persistData(found, url, screenId, dataKeyOf(found, url), answer))),
      (effect) => onFailure === undefined ? keepShown(effect) : Effect.catch(effect, onFailure),
      Effect.catchCause(reportDrawFailure),
      Effect.forkIn(generation().scope),
    )
  }

  /** A part's data replaced in place, its resources bound again from it: if the part
   * still shows what it showed when asked. */
  const redraw = (part: Part, url: URL, page: Option.Option<ScreenId>, data: unknown) => reconcileResources(part, url, page, data, constFalse)

  return { startResources, bindResources, readyScreen, planBindings, startJobs, retryResource, refreshResources: loadBindings, duringRefresh, acceptRead, revalidate, redraw, shownOver }
})

export type Resources = Effect.Success<ReturnType<typeof make>>

/** A screen's resources, for every piece that binds, loads or draws them again. */
export class ScreenResources extends Context.Service<ScreenResources, Resources>()("adeptus/router/ScreenResources") {}

export const layer = Layer.effect(ScreenResources, make())
