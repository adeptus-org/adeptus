import {
  Array as Arr,
  Boolean as Bool,
  Clock,
  Context,
  Effect,
  Fiber,
  Match,
  Option,
  Record,
  Result,
  Scope,
} from "effect"
import { constTrue } from "effect/Function"
import { Navigation } from "../../Navigation"
import type { DataKey, ScreenId } from "../../Ids"
import { showPending, showRead } from "../../query/PublishedResource"
import { allowsNoStore, type AnyRouteQuery } from "../../query/RouteQuery"
import { prepareResources, preparedFor } from "./ResourcePlan"
import { Loads } from "../../loads/Loads"
import { fromPorts } from "../../store/Store"
import { remainingAt, spent } from "../../store/Store"
import type { CacheRead, Lifetime } from "../../store/Store"
import { address, dataKeyOf } from "../reads/Addresses"
import { keepShown } from "../Background"
import { resourceAnswer } from "../screen/Failures"
import { isFresh, loadedAgain, pageOf, partAt, shownAs, showsReady, withPart } from "../screen/Parts"
import { bindingPlan } from "./ResourceBindings"
import type { Binding } from "./ResourceBindings"
import type { ResourceRead } from "./ResourceReads"
import type { Changed } from "../screen/Screens"
import { Arrival, missing } from "../firstscreen/Arrival"
import { layoutsOf } from "../screen/State"
import type { Found, LayoutScreen, LoadErrorData, Part, ReadyData, ResourceShown } from "../screen/State"

import type { Started } from "./ResourceStart"
import type { HeldAnswer } from "./ResourceSources"

import { EngineConfig } from "../Config"
import { ScreenState } from "../screen/Screens"
import type { Update } from "../session/Owners"
import { Owners } from "../session/Owners"
import { ResourceReading } from "./ResourceReads"
import { ResourceSources } from "./ResourceSources"
import { Rebinding, RefreshPolicy, type RefreshRead } from "./Refreshes"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { drawnThenRetained, EntryHistory } from "../history/EntryRetention"
import { PendingChanges } from "../actions/PendingChanges"
import * as Wiring from "../../effect/Wiring"

// A screen's resources bound to the match that mounts them: what each shows, the loads
// that deliver to the part of the screen that still shows them, and binding them again
// when that part's data changes.

/** What the history entry kept of a resource's key, as memory would hold it: stale,
 * drawn until its load ends. */
const keptOf = (values: ReadonlyMap<string, unknown>, key: string): Option.Option<HeldAnswer> =>
  Option.map(Option.fromUndefinedOr(values.get(key)), (data) => ({
    data,
    stale: true,
    lifetime: { freshFor: 0, usableFor: null } satisfies Lifetime,
  }))

/** One resource of a level as it is bound: what it shows now, and where that came from. */
export interface BoundResource {
  readonly name: string
  readonly read: ResourceRead
  /** When it was bound: what a held answer's age counts from. */
  readonly at: number
  readonly held: Option.Option<HeldAnswer>
  /** Whether what it shows is only what the history entry kept. */
  readonly fromHistory: boolean
}

/** A level's resources, bound to its match: what each shows, and the loads that answer them. */
export interface LevelResources {
  readonly bound: ReadonlyArray<BoundResource>
  readonly resources: Part["resources"]
  readonly loads: ReadonlyArray<Effect.Effect<void>>
}

/** What a page's screen is made of, besides its match and address. */
export interface ReadyInput {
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
}

/** The readers of a mounted key are known before dispatch. The result goes
 * straight to these targets, never to a reader that arrives later. */
export interface LevelRefresh {
  readonly key: DataKey
  readonly prepare: Effect.Effect<PreparedRefresh, never, Scope.Scope>
}

export interface PreparedRefresh {
  readonly read: Effect.Effect<CacheRead, LoadErrorData>
  readonly draw: (answer: CacheRead) => Effect.Effect<void>
  /** The read failed: its parts keep what they show, and say why. */
  readonly keep: (error: LoadErrorData) => Effect.Effect<void>
}

/** A screen's resources, as every piece that binds, loads or draws them again uses them. */
export interface Resources {
  /** A level's resources, bound to the match that will be mounted. */
  readonly bindResources: (
    found: Found,
    url: URL,
    data: unknown,
    page: Option.Option<ScreenId>,
    early: Started,
  ) => Effect.Effect<LevelResources>
  /** The screen of a route whose data is here, and what starts once it is drawn. */
  readonly readyScreen: (
    found: Found,
    url: URL,
    given: ReadyInput,
  ) => Effect.Effect<{ readonly screen: ReadyData; readonly start: Effect.Effect<void> }>
  /** Binds a part's resources again from new data, in the part as it is now, while it
   * still shows what it showed when asked and `current` holds. */
  readonly reconcile: (
    part: Part,
    url: URL,
    page: Option.Option<ScreenId>,
    data: unknown,
    update: Update,
  ) => Effect.Effect<void>
  /** A part's data replaced in place, its resources bound again from it: if the part
   * still shows what it showed when asked. */
  readonly redraw: (part: Part, url: URL, page: Option.Option<ScreenId>, data: unknown) => Effect.Effect<void>
  /** Loads again the mounted bindings of the keys it includes, as part of a refresh. */
  readonly refreshBindings: (
    levels: ReadonlyArray<LevelRefresh>,
    includes: (key: DataKey, read: ResourceRead) => boolean,
    force: boolean,
    refresh: RefreshRead,
  ) => Effect.Effect<void>
  /** Loads the mounted bindings of a resource's key again (`router.retryResource`). */
  readonly retryResource: (key: string) => Effect.Effect<void>
}

/** A screen's resources: bound to the match that mounts them, delivered to the part
 * of the screen that still shows them, and bound again when that data changes. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const backend = yield* Navigation
  const store = yield* fromPorts
  const loads = yield* Loads
  const clock = yield* Clock.Clock
  const { server } = yield* EngineConfig
  const delivers = Option.isNone(server)
  const { now, modify, publishWith, behindScreen } = yield* ScreenState
  const { mountOwner, liveOwner } = yield* Owners
  const { retainedRead } = yield* ResourceReading
  const { readResource, reserved, onceHeld, heldFrom, streamed } = yield* ResourceSources
  const { start: newRefresh } = yield* RefreshPolicy
  const prepare = prepareResources(delivers, retainedRead)
  const {
    bindShipped,
    supersede,
    blocksPrevious,
    first: { onceOf, answersFirstRead, wasShipped },
  } = yield* ShippedAnswers
  const { persistData, persistResource, resourcesFromEntry } = yield* EntryHistory
  const { shownOver } = yield* PendingChanges

  /** A level's resources, bound to the match that will be mounted: what each shows
   * now (what memory holds is Ready at once, so Back finds it as it was; the rest
   * Loading), and the loads of those it does not hold fresh. One started for this
   * screen is its answer, however briefly it stays fresh. */
  const bindResources = Effect.fnUntraced(function* (
    found: Found,
    url: URL,
    data: unknown,
    page: Option.Option<ScreenId>,
    early: Started,
  ) {
    const owner = mountOwner(found)
    const plan = yield* Option.match(preparedFor(early.prepared, found, data), {
      onSome: Effect.succeed,
      onNone: () => prepare(found, url, data, early.keys),
    })
    const snapshots =
      Option.isSome(page) && Option.isNone(early.afterAction)
        ? yield* resourcesFromEntry(found, url, early.entryState, plan)
        : new Map<string, unknown>()
    const bound = plan.reads.map(({ name, read, started }) => {
      owner.resources.set(name, read)
      const at = clock.currentTimeMillisUnsafe()
      const privatePending = allowsNoStore(read.asked) && Option.isSome(reserved(read, early.initialReads))
      const present = Option.filter(
        Option.orElse(store.peek(read.key), () => onceHeld(read)),
        (held) => !privatePending || !blocksPrevious(read.key, read.asked, held.data),
      )
      const held = Option.filter(
        Option.orElse(present, () => Option.filter(keptOf(snapshots, read.key), () => !privatePending)),
        () => Option.isNone(early.afterAction) && Option.isNone(read.keyError),
      )
      if (Option.isSome(held) && started === undefined) {
        const source = Match.value(present).pipe(
          Match.tag("None", () => "history" as const),
          Match.when(
            () => wasShipped(read.key, read.asked) || Option.isSome(onceOf(read.key, read.asked)),
            () => "ssr" as const,
          ),
          Match.orElse(() => "cache" as const),
        )
        heldFrom(name, read, source, held.value.stale)
      }
      return {
        name,
        read,
        at,
        held,
        fromHistory: Option.isNone(present) && Option.isSome(held),
        started: Option.fromUndefinedOr(started),
      }
    })
    const loads = bound
      .filter(
        ({ read, held, fromHistory }) =>
          !early.revalidations.has(read.key) &&
          !isFresh(held) &&
          (fromHistory || !Option.exists(held, ({ data }) => answersFirstRead(read.key, read.asked, data))),
      )
      .map(({ name, read, held, started }) => {
        const stale = Option.isSome(held) && Option.isNone(started)
        const binding = { found, url, page, name, read }
        const waiting = Option.map(reserved(read, early.initialReads), (refresh) => {
          const bound = () => owner.resources.get(name) === read && Option.isSome(partAt(now().screen, found, page))
          const fallback = (waiting: (query: AnyRouteQuery) => boolean) =>
            Effect.suspend(() =>
              refreshBindings(
                [],
                (key, candidate) => key === read.key && waiting(candidate.asked),
                stale && !isFresh(store.peek(read.key)),
                refresh,
              ),
            )
          return streamed(name, read, bindShipped(read.key, read.asked, found.route.id, bound, fallback))
        })
        return loadResource(binding, {
          wait: Option.getOrElse(waiting, () => Effect.succeed(missing)),
          force: (firstAnswer) => stale && !firstAnswer && !isFresh(store.peek(read.key)),
          started: Option.map(started, (fiber) => Fiber.join(fiber)),
          refresh: early.initialReads,
        })
      })
    return {
      bound,
      resources: Object.fromEntries([
        ...bound.map(({ name, read, held }) => [name, showRead(read, shownAs(held))] as const),
        ...plan.pending.map(showPending),
      ]),
      loads: Bool.match(delivers, { onTrue: () => loads, onFalse: () => [] }),
    }
  })

  const readyScreen = Effect.fn("Router.readyScreen", { captureStackTrace: false })(function* (
    found: Found,
    url: URL,
    given: ReadyInput,
  ) {
    const { data: loaded, layouts, storable, lifetime, at, screenId, early } = given
    const key = dataKeyOf(found, url)
    const href = address(url)
    // Drawn with the changes still pending over it: never the base first.
    const data = yield* shownOver(key, loaded)
    const { bound, resources, loads } = yield* bindResources(found, url, data, Option.some(screenId), early)
    const screen: ReadyData = {
      _tag: "Ready",
      screenId,
      matchId: found.matchId,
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
    const held = bound
      .filter(({ fromHistory }) => !fromHistory)
      .flatMap(({ name, read, held, at }) => Option.toArray(held).map((held) => ({ name, read, held, at })))
    // Started once the screen is drawn, for that screen only: another screen
    // interrupts the waiting, never the load, whose result stays in the cache.
    const persistHeld = Effect.andThen(
      persistData(found, url, screenId, key, { data: loaded, storable, lifetime, at }),
      Effect.when(
        Effect.forEach(
          held,
          ({ name, read, held, at }) =>
            persistResource(found.route, href, screenId, read, name, {
              data: held.data,
              storable: true,
              lifetime: held.lifetime,
              at,
            }),
          { discard: true },
        ),
        Effect.succeed(storable),
      ),
    )
    const load = Effect.forEach(loads, (job) => behindScreen(job), { discard: true })
    return { screen, start: Effect.andThen(persistHeld, load) }
  })

  /** The binding that requested a value owns its delivery, including no-store
   * responses and failures, which have no Store notification. */
  const loadResource: (
    binding: Binding,
    plan: {
      readonly wait: Effect.Effect<Arrival>
      readonly force: (firstAnswer: boolean) => boolean
      readonly started: Option.Option<Effect.Effect<CacheRead, LoadErrorData>>
      readonly refresh: Option.Option<RefreshRead>
    },
  ) => Effect.Effect<void> = Effect.fn("Router.loadResource")(function* (binding, plan) {
    const { found, url, page, name, read } = binding
    const { started, refresh } = plan
    /** Whether this read is still the one its match binds, and no newer refresh took it. */
    const current = () => Option.exists(liveOwner(found), (owner) => owner.resources.get(name) === read)
    /** Whether, besides, the screen still shows the part it belongs to. */
    const bound = () => current() && Option.isSome(partAt(now().screen, found, page))
    if (!bound()) return
    const deliver = (value: ResourceShown) =>
      publishWith(({ screen }) =>
        Option.flatMap(Option.liftPredicate(screen, current), (screen) => {
          // Compare inside the publication. A store notification may have won the
          // race since the load finished. Retention still runs for this answer.
          const shownAlready =
            value._tag === "Ready" &&
            Option.exists(partAt(screen, found, page), (part) => showsReady(part.resources[name], value.value))
          return Option.map(
            Option.flatMap(
              Option.liftPredicate(screen, () => !shownAlready),
              (screen) =>
                withPart(screen, found, page, (part) => ({
                  ...part,
                  resources: { ...part.resources, [name]: showRead(read, value) },
                })),
            ),
            (screen) => ({ screen }),
          )
        }),
      )
    const persistTo = (answer: Parameters<typeof persistResource>[5]) =>
      Effect.forEach(
        Option.toArray(Option.filter(page, bound)),
        (screenId) => persistResource(found.route, address(url), screenId, read, name, answer),
        { discard: true },
      )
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
        Effect.result(
          Option.match(started, {
            onSome: (early) => resourceAnswer(early, found.route.id, read.asked.source.definition),
            onNone: () => {
              const job = readResource(name, read, force, false)
              return Option.match(refresh, {
                onSome: (refresh) => resourceAnswer(refresh.read(job), found.route.id, read.asked.source.definition),
                onNone: () => job,
              })
            },
          }),
        ),
        Result.match({
          onFailure: (error) => deliver({ _tag: "Failed", error }),
          onSuccess: (answer) =>
            Effect.andThen(
              drawnThenRetained(answer, deliver({ _tag: "Ready", value: answer.data }), persistTo(answer)),
              Effect.when(
                Effect.suspend(() => readGroup([binding], true, Option.none())),
                Effect.succeed(!firstAnswer && loadedAgain[answer.source] && !force),
              ),
            ),
        }),
      )
    yield* Arrival.match(shipped, {
      Failed: ({ error }) => deliver({ _tag: "Failed", error }),
      Missing: answered,
      // An invalidation or an omitted frame schedules one read for the mounted key.
      Scheduled: () => Effect.void,
      Adopted: answered,
      Once: ({ value }) =>
        Effect.andThen(
          Effect.forEach(
            Option.toArray(page),
            (screenId) =>
              persistResource(found.route, address(url), screenId, read, name, {
                data: value,
                storable: false,
                lifetime: spent,
                at: clock.currentTimeMillisUnsafe(),
              }),
            { discard: true },
          ),
          deliver({ _tag: "Ready", value }),
        ),
      // The cache kept nothing. Apply the same freshness policy to the
      // delivered value as to one adopted in memory.
      Delivered: ({ value, lifetime, at, staleOnArrival }) => {
        const remaining = remainingAt(lifetime, at, clock.currentTimeMillisUnsafe())
        return Bool.match(remaining.usableFor === 0, {
          onTrue: answered,
          onFalse: () =>
            Effect.andThen(
              Effect.andThen(
                deliver({ _tag: "Ready", value }),
                Effect.suspend(() => persistTo({ data: value, storable: true, lifetime, at })),
              ),
              Effect.when(
                Effect.suspend(answered),
                Effect.sync(() => remaining.freshFor === 0 && !staleOnArrival && bound()),
              ),
            ),
        })
      },
    })
  })

  /** One execution, projected onto the bindings present at dispatch. A later
   * binding has to read through the store under its own policy. */
  const dispatch = (
    key: DataKey,
    job: Effect.Effect<CacheRead, LoadErrorData>,
    targets: ReadonlyArray<Binding>,
    force: boolean,
    refresh: Option.Option<RefreshRead>,
    level?: Pick<PreparedRefresh, "draw" | "keep">,
  ) => {
    const run = Effect.gen(function* () {
      const first = Arr.head(targets)
      if (force && Option.isSome(first)) yield* supersede(key, first.value.read.asked)
      const result = yield* Effect.result(
        Option.match(refresh, {
          onNone: () => job,
          onSome: (shared) => shared.read(job),
        }),
      )
      const answer = Effect.fromResult(result)
      const deliveries = yield* startJobs(
        targets.map((binding) =>
          loadResource(binding, {
            wait: Effect.succeed(missing),
            force: () => force,
            started: Option.some(answer),
            refresh,
          }),
        ),
      )
      if (level) yield* keepShown(Effect.tapError(Effect.flatMap(answer, level.draw), level.keep))
      yield* Fiber.awaitAll(deliveries)
    })
    // A live feed's next read waits until this answer is on screen, not only read.
    const shown = Effect.scoped(Effect.andThen(loads.current().hints.using(key), run))
    return Option.match(refresh, { onNone: () => shown, onSome: (shared) => shared.during(key)(shown) })
  }

  const readGroup = (targets: Arr.NonEmptyArray<Binding>, force: boolean, refresh: Option.Option<RefreshRead>) => {
    const { name, read } = targets[0]
    return dispatch(read.key, readResource(name, read, force, false), targets, force, refresh)
  }

  /** A newly bound key belongs to the refresh that supplied its arguments,
   * even when a previous visit left a fresh answer in memory. */
  const rebound = Effect.fnUntraced(function* (targets: Arr.NonEmptyArray<Binding>) {
    const { read } = targets[0]
    const refresh = Option.fromUndefinedOr(yield* Rebinding)
    const force = Option.exists(refresh, (one) => one.force)
    const held = store.peek(read.key)
    if (!force && isFresh(held) && Option.isNone(read.keyError)) return
    return yield* readGroup(
      targets,
      force || Option.isSome(held),
      Option.map(refresh, (one) => one.read),
    )
  })
  const planBindings = bindingPlan({
    store,
    prepare,
    load: Option.liftPredicate(rebound, () => delivers),
  })

  const startJobs = (jobs: ReadonlyArray<Effect.Effect<void>>) => Effect.forEach(jobs, (job) => behindScreen(job))

  const publishLevel = Effect.fn("Router.reconcileResources")(function* (
    part: Part,
    url: URL,
    page: Option.Option<ScreenId>,
    data: unknown,
    currentRead: () => boolean,
  ) {
    const owner = liveOwner(part)
    if (Option.isNone(owner)) return
    const mounted = owner.value
    const binding = yield* planBindings(mounted, url, page, data)
    yield* modify(({ screen }): Changed<ReadonlyArray<Effect.Effect<void>>> => {
      // The part as it is now, while it is still the one this read was for.
      const current = Option.filter(
        partAt(screen, mounted.found, page),
        (current) =>
          currentRead() &&
          Option.exists(liveOwner(current), (active) => active === mounted) &&
          Object.is(current.data, part.data),
      )
      return Option.match(current, {
        onNone: (): Changed<ReadonlyArray<Effect.Effect<void>>> => [[], Option.none()],
        onSome: (current) => {
          const next = binding.apply(current)
          const unchanged = Object.is(current.data, data) && current.resources === next.resources
          return [
            next.jobs,
            Option.map(
              Option.flatMap(
                Option.liftPredicate(screen, () => !unchanged),
                (screen) =>
                  withPart(screen, mounted.found, page, (part) => ({ ...part, data, resources: next.resources })),
              ),
              (screen) => ({ screen }),
            ),
          ]
        },
      })
    }, startJobs)
  }, Effect.scoped)

  // Store notifications and direct reads share the same mounted publication.
  const reconcile: Resources["reconcile"] = Effect.fnUntraced(function* (part, url, page, data, update) {
    const live = liveOwner(part)
    if (Option.isNone(live)) return
    const owner = live.value
    yield* owner.publication.apply(update, behindScreen, (valid, policy) => {
      const displayed = partAt(now().screen, owner.found, page)
      if (Option.isNone(displayed) || Object.is(displayed.value.data, data)) return Effect.void
      return publishLevel(displayed.value, url, page, data, valid).pipe(Effect.provideService(Rebinding, policy))
    })
  })

  const refreshBindings = Effect.fnUntraced(function* (
    levels: ReadonlyArray<LevelRefresh>,
    includes: (key: DataKey, read: ResourceRead) => boolean,
    force: boolean,
    refresh: RefreshRead,
  ) {
    const screen = now().screen
    const url = new URL(screen.href, yield* backend.currentUrl)
    // On a server (no `resources`) nothing is mounted to load again.
    const collect = (part: Part, page: Option.Option<ScreenId>): ReadonlyArray<Binding> =>
      Option.toArray(liveOwner(part)).flatMap((owner) =>
        Array.from(owner.resources)
          .filter(([, read]) => delivers && includes(read.key, read))
          .map(([name, prior]) => {
            // Only a mounted binding can change hands. Its object identity
            // retires older deliveries without revoking future uses of the key.
            const read = { ...prior }
            owner.resources.set(name, read)
            return { found: owner.found, url, page, name, read }
          }),
      )
    const bindings = [
      ...layoutsOf(screen).flatMap((layout) => collect(layout, Option.none())),
      ...Option.toArray(pageOf(screen)).flatMap((page) => collect(page, Option.some(page.screenId))),
    ]
    const resources = Arr.groupBy(bindings, ({ read }) => read.key)
    const onlyResources = Object.values(resources).filter(
      ([binding]) => !levels.some(({ key }) => key === binding.read.key),
    )
    // The first owner that still needs a group launches it for all current
    // aliases. Share only the decision to launch, never a completed value.
    const mounted = ({ found, name, read }: Binding) =>
      Option.exists(liveOwner(found), (owner) => owner.resources.get(name) === read)
    const groups = yield* Effect.forEach(onlyResources, (targets) =>
      Effect.gen(function* () {
        const launch = yield* Effect.cached(
          Effect.suspend(() => {
            const remaining = targets.filter(mounted)
            if (!Arr.isArrayNonEmpty(remaining)) return Effect.void
            return Effect.asVoid(behindScreen(readGroup(remaining, force, Option.some(refresh))))
          }),
        )
        return { targets, launch }
      }),
    )
    const ready = (includesOwner: (key: DataKey) => boolean) =>
      Effect.suspend(() => {
        if (now().screen.screenId !== screen.screenId) return Effect.void
        return Effect.forEach(
          groups,
          ({ targets, launch }) =>
            targets.some((binding) => includesOwner(dataKeyOf(binding.found, url)) && mounted(binding))
              ? launch
              : Effect.void,
          { discard: true },
        )
      })
    // Only a slot's own level can change its arguments. Never wait on a sibling.
    yield* ready((key) => !levels.some((level) => level.key === key))
    yield* Effect.forEach(
      levels,
      (level) =>
        Effect.scoped(
          Effect.gen(function* () {
            const prepared = yield* level.prepare
            yield* dispatch(
              level.key,
              prepared.read,
              Option.getOrElse(Record.get(resources, level.key), () => []),
              force,
              Option.some(refresh),
              prepared,
            )
            yield* ready((key) => key === level.key)
          }),
        ),
      { concurrency: "unbounded", discard: true },
    )
  })

  const retryResource = Effect.fn("Router.retryResource")(function* (key: string) {
    const refresh = yield* newRefresh([])
    yield* refreshBindings([], (name) => name === key, true, refresh)
  })

  return ScreenResources.of({
    bindResources,
    readyScreen,

    reconcile,
    redraw: (part, url, page, data) => publishLevel(part, url, page, data, constTrue),
    refreshBindings,
    retryResource,
  })
})

/** A screen's resources, for every piece that binds, loads or draws them again. */
export class ScreenResources
  extends /*#__PURE__*/ Context.Service<ScreenResources, Resources>()("adeptus/router/ScreenResources") {}

export const piece = /*#__PURE__*/ Wiring.piece(ScreenResources, make())
