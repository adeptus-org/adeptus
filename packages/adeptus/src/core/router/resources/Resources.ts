import { Boolean as Bool, Clock, Context, Effect, Fiber, Match, Option, Result, Scope } from "effect"
import { constFalse, constTrue } from "effect/Function"
import { Navigation } from "../../Navigation"
import type { DataKey, ScreenId } from "../../Ids"
import { showPending, showRead } from "../../query/PublishedResource"
import { allowsNoStore } from "../../query/RouteQuery"
import { prepareResources, preparedFor } from "./ResourcePlan"
import { fromPorts } from "../../store/Store"
import { remainingAt, spent } from "../../store/Store"
import type { CacheRead, Lifetime } from "../../store/Store"
import { address, dataKeyOf } from "../reads/Addresses"
import { resourceAnswer } from "../screen/Failures"
import { isFresh, loadedAgain, pageOf, partAt, shownAs, showsReady, withPart } from "../screen/Parts"
import { bindingPlan, sameRead } from "./ResourceBindings"
import type { Binding, BindingUpdate } from "./ResourceBindings"
import type { ResourceRead } from "./ResourceReads"
import type { Changed } from "../screen/Screens"
import { Arrival, missing } from "../firstscreen/Arrival"
import { layoutsOf } from "../screen/State"
import type { Found, LayoutScreen, LoadErrorData, Part, ReadyData, ResourceShown } from "../screen/State"
import * as RefreshReads from "./RefreshReads"
import type { Owner } from "../session/Owners"
import type { Started } from "./ResourceStart"
import type { HeldAnswer } from "./ResourceSources"

import { EngineConfig } from "../Config"
import { ScreenState } from "../screen/Screens"
import { Owners } from "../session/Owners"
import { ResourceReading } from "./ResourceReads"
import { ResourceSources } from "./ResourceSources"
import { RefreshesUnderway } from "./Refreshes"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { drawnThenRetained, EntryHistory } from "../history/EntryRetention"
import { PendingChanges } from "../actions/PendingChanges"
import * as Wiring from "../../effect/Wiring"

// A screen's resources bound to the match that mounts them: what each shows, the loads
// that deliver to the part of the screen that still shows them, and binding them again
// when that part's data changes.

/** What the history entry kept of a resource's key, as memory would hold it: stale,
 * drawn until its load ends. */
const keptOf = (early: Started, key: string): Option.Option<HeldAnswer> =>
  Option.map(Option.fromUndefinedOr(early.kept.get(key)), (data) => ({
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
  /** How a mounted match's resources are bound again from new data: the keys it reads
   * are retained while the scope lasts. */
  readonly planBindings: (
    owner: Owner,
    url: URL,
    page: Option.Option<ScreenId>,
    data: unknown,
    force: (key: string) => boolean,
  ) => Effect.Effect<BindingUpdate, never, Scope.Scope>
  /** Runs loads behind the screen on display. */
  readonly startJobs: (jobs: ReadonlyArray<Effect.Effect<void>>) => Effect.Effect<void>
  /** Binds a part's resources again from new data, in the part as it is now, while it
   * still shows what it showed when asked and `current` holds. */
  readonly reconcile: (
    part: Part,
    url: URL,
    page: Option.Option<ScreenId>,
    data: unknown,
    current: () => boolean,
  ) => Effect.Effect<void>
  /** A part's data replaced in place, its resources bound again from it: if the part
   * still shows what it showed when asked. */
  readonly redraw: (part: Part, url: URL, page: Option.Option<ScreenId>, data: unknown) => Effect.Effect<void>
  /** Loads again the mounted bindings of the keys it includes, as part of a refresh. */
  readonly refreshResources: (
    includes: (key: DataKey) => boolean,
    force: boolean,
    refresh: RefreshReads.RefreshRead,
  ) => Effect.Effect<void>
  /** Loads the mounted bindings of a resource's key again (`router.retryResource`). */
  readonly retryResource: (key: string) => Effect.Effect<void>
}

/** A screen's resources: bound to the match that mounts them, delivered to the part
 * of the screen that still shows them, and bound again when that data changes. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const newRefresh = yield* RefreshReads.make
  const backend = yield* Navigation
  const store = yield* fromPorts
  const clock = yield* Clock.Clock
  const { server } = yield* EngineConfig
  const delivers = Option.isNone(server)
  const { now, modify, publishWith, behindScreen } = yield* ScreenState
  const { mountOwner, liveOwner } = yield* Owners
  const { retainedRead } = yield* ResourceReading
  const { readResource, reserved, onceHeld, heldFrom, streamed } = yield* ResourceSources
  const { latestFor } = yield* RefreshesUnderway
  const prepare = prepareResources(delivers, retainedRead)
  const {
    bindShipped,
    supersede,
    blocksPrevious,
    first: { onceOf, answersFirstRead, wasShipped },
  } = yield* ShippedAnswers
  const { persistData, persistResource } = yield* EntryHistory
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
    const bound = plan.reads.map(({ name, read }): BoundResource => {
      owner.resources.set(name, read)
      const at = clock.currentTimeMillisUnsafe()
      const privatePending = allowsNoStore(read.asked) && Option.isSome(reserved(read, early.initialReads))
      const present = Option.filter(
        Option.orElse(store.peek(read.key), () => onceHeld(read)),
        (held) => !privatePending || !blocksPrevious(read.key, read.asked, held.data),
      )
      const held = Option.filter(
        Option.orElse(present, () => Option.filter(keptOf(early, read.key), () => !privatePending)),
        () => Option.isNone(early.afterAction) && Option.isNone(read.keyError),
      )
      if (Option.isSome(held) && !early.loads.has(read.key)) {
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
      return { name, read, at, held, fromHistory: Option.isNone(present) && Option.isSome(held) }
    })
    const loads = bound
      .filter(
        ({ read, held, fromHistory }) =>
          !isFresh(held) &&
          (fromHistory || !Option.exists(held, ({ data }) => answersFirstRead(read.key, read.asked, data))),
      )
      .map(({ name, read, held }) => {
        const started = Option.fromUndefinedOr(early.loads.get(read.key))
        const stale = Option.isSome(held) && Option.isNone(started)
        const binding = { found, url, page, name, read }
        const waiting = Option.map(reserved(read, early.initialReads), () => {
          const bound = () =>
            sameRead(owner.resources.get(name), read) && Option.isSome(partAt(now().screen, found, page))
          return streamed(name, read, bindShipped(read.key, read.asked, found.route.id, bound))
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
      readonly started: Option.Option<Fiber.Fiber<CacheRead, LoadErrorData>>
      readonly refresh: Option.Option<RefreshReads.RefreshRead>
    },
  ) => Effect.Effect<void> = Effect.fn("Router.loadResource")(function* (binding, plan) {
    const { found, url, page, name, read } = binding
    const { started, refresh } = plan
    /** Whether this read is still the one its match binds, and no newer refresh took it. */
    const current = () =>
      !Option.exists(refresh, (refresh) => !refresh.current(read.key)) &&
      Option.exists(liveOwner(found), (owner) => sameRead(owner.resources.get(name), read))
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
          Option.match(
            Option.filter(started, () => !force),
            {
              onSome: (early) => resourceAnswer(Fiber.join(early), found.route.id, read.asked.source.definition),
              onNone: () => {
                const job = readResource(name, read, force, false)
                return Option.match(refresh, {
                  onSome: (refresh) =>
                    resourceAnswer(refresh.read(read.key, job), found.route.id, read.asked.source.definition),
                  onNone: () => job,
                })
              },
            },
          ),
        ),
        Result.match({
          onFailure: (error) => deliver({ _tag: "Failed", error }),
          onSuccess: (answer) =>
            Effect.andThen(
              drawnThenRetained(answer, deliver({ _tag: "Ready", value: answer.data }), persistTo(answer)),
              Effect.when(
                Effect.suspend(() => reloadResource(binding, true, Option.none())),
                Effect.succeed(!firstAnswer && loadedAgain[answer.source] && !force),
              ),
            ),
        }),
      )
    yield* Arrival.match(shipped, {
      Failed: ({ error }) => deliver({ _tag: "Failed", error }),
      Missing: answered,
      // Its invalidation schedules a single refresh for all bindings of this key.
      Expired: () => Effect.void,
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

  /** Bound again during a refresh of its part: that refresh's read, forced as it is. */
  const rebound = (binding: Binding, force: boolean) => {
    const refresh = latestFor(binding.found)
    return reloadResource(
      binding,
      force || Option.exists(refresh, (one) => one.force),
      Option.map(refresh, (one) => one.read),
    )
  }
  const planBindings = bindingPlan({
    store,
    prepare,
    load: Option.liftPredicate(rebound, () => delivers),
  })

  const startJobs = (jobs: ReadonlyArray<Effect.Effect<void>>) =>
    Effect.forEach(jobs, (job) => behindScreen(job), { discard: true })

  const reconcile = Effect.fn("Router.reconcileResources")(function* (
    part: Part,
    url: URL,
    page: Option.Option<ScreenId>,
    data: unknown,
    currentRead: () => boolean,
  ) {
    const owner = liveOwner(part)
    if (Option.isNone(owner)) return
    const mounted = owner.value
    const binding = yield* planBindings(mounted, url, page, data, constFalse)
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

  /** Retry just the mounted bindings for this resource key. The jobs belong to
   * their screen and use the store's shared fetch even across layouts. */
  const refreshResources = Effect.fnUntraced(function* (
    includes: (key: DataKey) => boolean,
    force: boolean,
    refresh: RefreshReads.RefreshRead,
  ) {
    const screen = now().screen
    const url = new URL(screen.href, yield* backend.currentUrl)
    // On a server (no `resources`) nothing is mounted to load again.
    const collect = (part: Part, page: Option.Option<ScreenId>): ReadonlyArray<Binding> =>
      Option.toArray(liveOwner(part)).flatMap((owner) =>
        Array.from(owner.resources)
          .filter(([, read]) => delivers && includes(read.key))
          .map(([name, read]) => ({ found: owner.found, url, page, name, read })),
      )
    const bindings = [
      ...layoutsOf(screen).flatMap((layout) => collect(layout, Option.none())),
      ...Option.toArray(pageOf(screen)).flatMap((page) => collect(page, Option.some(page.screenId))),
    ]
    yield* startJobs(
      bindings.map((binding) =>
        reloadResource(binding, force, Option.some(refresh)).pipe(refresh.during(binding.read.key)),
      ),
    )
  })

  const retryResource = Effect.fn("Router.retryResource")(function* (key: string) {
    const refresh = yield* newRefresh([])
    yield* refreshResources((name) => name === key, true, refresh)
  })

  return ScreenResources.of({
    bindResources,
    readyScreen,
    planBindings,
    startJobs,
    reconcile,
    redraw: (part, url, page, data) => reconcile(part, url, page, data, constTrue),
    refreshResources,
    retryResource,
  })
})

/** A screen's resources, for every piece that binds, loads or draws them again. */
export class ScreenResources
  extends /*#__PURE__*/ Context.Service<ScreenResources, Resources>()("adeptus/router/ScreenResources") {}

export const piece = /*#__PURE__*/ Wiring.piece(ScreenResources, make())
