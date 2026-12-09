import { Boolean as Bool, Effect, Fiber, FiberSet, Option, Result, Scope } from "effect"
import { Navigation } from "../../navigation/Navigation"
import type { ScreenId } from "../Ids"
import type { MountedRoute, Resource } from "../Route"
import { isRouteQuery } from "../RouteQuery"
import { holdsRedacted } from "../redacted"
import { Store } from "../Store"
import type { CacheRead } from "../Store"
import { address, dataKeyOf } from "./Addresses"
import { keepShown, reportDrawFailure } from "./Background"
import type { Generation } from "./Generations"
import type { Owner } from "./Owners"
import { isFresh, isScreen, pageOf, partAt, shownAs, withPart } from "./Parts"
import type { ResourceRead } from "./ResourceReads"
import type { Changed } from "./Screens"
import { Arrival } from "./Shipped"
import { layoutsOf } from "./State"
import type { Found, LayoutScreen, LoadErrorData, Part, ReadyData, ResourceShown, State } from "./State"

/** The loads of a navigation's resources started before it commits, by key. */
export type Started = Map<string, Fiber.Fiber<CacheRead, LoadErrorData>>

/** One resource of a mounted match: where its answers are delivered. */
export interface Binding<Services> {
  readonly found: Found
  readonly url: URL
  /** The screen of the page it belongs to, or none for a layout's. */
  readonly page: Option.Option<ScreenId>
  readonly name: string
  readonly read: ResourceRead<Services>
}

export interface BindingUpdate {
  readonly owner: Owner
  readonly apply: (part: Part) => { readonly resources: Part["resources"]; readonly jobs: ReadonlyArray<Effect.Effect<void>> }
}

/** Whether a server may ship a resource: a query, and none whose schemas hold a secret. */
export const shippable = (resource: Resource) =>
  Option.exists(Option.liftPredicate(resource, isRouteQuery), ({ source: { definition } }) =>
    ![definition.args, definition.success, definition.error].some(holdsRedacted))

/** A screen's resources: bound to the match that mounts them, started as soon as their
 * data is here, delivered to the part of the screen that still shows them, and bound
 * again when that data changes. */
export const make = Effect.fnUntraced(function*<Services>(deps: {
  /** Whether a screen's resources are delivered to it: not on a server's render. */
  readonly delivers: boolean
  readonly onResourceStarted: ((key: string, answer: Effect.Effect<CacheRead, LoadErrorData>) => void) | undefined
  /** Where the work behind the screen on display runs: interrupted when another takes its place. */
  readonly screenFibers: FiberSet.FiberSet<unknown, unknown>
  readonly now: () => State
  readonly modify: <A>(change: (state: State) => Changed<A>, afterDraw?: (result: A) => Effect.Effect<void>) => Effect.Effect<A>
  readonly publishWith: (change: (state: State) => Option.Option<Partial<State>>) => Effect.Effect<void>
  readonly generation: () => Generation
  readonly mounted: WeakMap<object, Owner>
  readonly liveOwner: (part: { readonly params: object }) => Option.Option<Owner>
  readonly readKey: (found: Found, read: ResourceRead<Services>, force: boolean) => Effect.Effect<CacheRead, LoadErrorData>
  readonly read: (found: Found, url: URL, formData: Option.Option<FormData>, force: boolean) => Effect.Effect<CacheRead, LoadErrorData>
  readonly resourceRead: (owner: Found, url: URL, name: string, resource: Resource) => Effect.Effect<ResourceRead<Services>>
  /** Whether a server's render is still sending the key: whoever would load it waits instead. */
  readonly isReserved: (key: string) => boolean
  readonly awaitShipped: (key: string, asked: ResourceRead<Services>["asked"], routeId: Found["route"]["id"]) => Effect.Effect<Arrival>
  readonly persistData: (found: Found, url: URL, screenId: ScreenId, key: string, data: unknown, keep: boolean) => Effect.Effect<void>
  readonly persistResource: (route: MountedRoute, href: string, screenId: ScreenId, read: ResourceRead<Services>, name: string, value: unknown, keep: boolean) => Effect.Effect<void>
}) {
  const backend = yield* Navigation
  const store = yield* Store
  const scope = yield* Scope.Scope
  const { delivers, screenFibers, now, modify, publishWith, generation, mounted, liveOwner, readKey, read, resourceRead, isReserved, awaitShipped, persistData, persistResource } = deps
  // Resource bindings belong to the match that will be mounted. Preparing a
  // concurrent navigation must never change the bindings of the visible screen.
  const mountOwner = (found: Found): Owner => {
    const owner = { found, generation: generation(), resources: new Map<string, string>() }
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
          const read = yield* resourceRead(at, url, name, resource)
          const held = isReserved(read.key) || into.has(read.key) || Option.isSome(store.peek(read.key))
          yield* Effect.when(
            Effect.gen(function*() {
              const fiber = yield* Effect.forkIn(readKey(at, read, false), scope)
              into.set(read.key, fiber)
              deps.onResourceStarted?.(read.key, Fiber.join(fiber))
            }),
            Effect.succeed(!held),
          )
        }),
      { discard: true },
    )


  /** A level's resources, bound to the match that will be mounted: what each shows
   * now (what memory holds is Ready at once, so Back finds it as it was; the rest
   * Loading), and the loads of those it does not hold fresh. One started for this
   * screen is its answer, however briefly it stays fresh. */
  const bindResources = Effect.fnUntraced(function*(found: Found, url: URL, data: unknown, page: Option.Option<ScreenId>, early: Started) {
    const owner = mountOwner(found)
    const bound = yield* Effect.forEach(
      Object.entries(found.route.resourcesOf({ data, params: found.params, search: found.search })),
      ([name, resource]) =>
        Effect.map(resourceRead(found, url, name, resource), (read) => {
          owner.resources.set(name, read.key)
          return { name, read, held: store.peek(read.key) }
        }),
    )
    const loads = bound.filter(({ held }) => !isFresh(held)).map(({ name, read, held }) =>
      loadResource({ found, url, page, name, read }, Option.isSome(held) && !early.has(read.key), Option.fromUndefinedOr(early.get(read.key))))
    return {
      bound,
      resources: Object.fromEntries(bound.map(({ name, held }) => [name, shownAs(held)])),
      loads: Bool.match(delivers, { onTrue: () => loads, onFalse: () => [] }),
    }
  })

  /** The screen of a route whose data is here, and what starts once it is drawn. */
  const readyScreen = Effect.fn("Router.readyScreen")(function*(found: Found, url: URL, given: {
    readonly data: unknown
    readonly layouts: ReadonlyArray<LayoutScreen>
    /** False for a no-store response: nothing of it goes to the history entry. */
    readonly keep: boolean
    /** A new screen's id, or the id of the screen it updates in place. */
    readonly screenId: ScreenId
    /** Its resources' loads, started as soon as its data was here. */
    readonly early: Started
  }) {
    const { data, layouts, keep, screenId, early } = given
    const key = dataKeyOf(found, url)
    const href = address(url)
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
    const held = bound.flatMap(({ name, read, held }) => Option.toArray(held).map(({ data }) => ({ name, read, data })))
    // Started once the screen is drawn, for that screen only: another screen
    // interrupts the waiting, never the load, whose result stays in the cache.
    const persistHeld = Effect.andThen(
      persistData(found, url, screenId, key, data, keep),
      Effect.when(
        Effect.forEach(held, ({ name, read, data }) => persistResource(found.route, href, screenId, read, name, data, true), { discard: true }),
        Effect.succeed(keep),
      ),
    )
    const load = Effect.forEach(loads, (job) => FiberSet.run(screenFibers, job), { discard: true })
    return { screen, start: Effect.andThen(persistHeld, load) }
  })

  /** The binding that requested a value owns its delivery, including no-store
   * responses and failures, which have no Store notification. */
  const loadResource: (
    binding: Binding<Services>,
    force: boolean,
    // Its load, if one was started before the screen committed: its answer is this one's.
    early: Option.Option<Fiber.Fiber<CacheRead, LoadErrorData>>,
  ) => Effect.Effect<void> = Effect.fn("Router.loadResource")(function*(binding, force, early) {
    const { found, url, page, name, read } = binding
    const bound = () => mounted.get(found.params)?.resources.get(name) === read.key && Option.isSome(partAt(now().screen, found, page))
    if (!bound()) return
    const deliver = (value: ResourceShown) =>
      publishWith(({ screen }) =>
        Option.map(
          Option.flatMap(Option.liftPredicate(screen, bound), (screen) =>
            withPart(screen, found, page, (part) => ({ ...part, resources: { ...part.resources, [name]: value } }))),
          (screen) => ({ screen }),
        )
      )
    /** Its answer: the load started for it, or its own read. One that did not come
     * from the network is loaded again behind what it shows, unless a server just sent it. */
    const answered = (again: boolean) =>
      Effect.flatMap(
        Effect.result(Option.match(Option.filter(early, () => !force), {
          onSome: (early) => Fiber.join(early),
          onNone: () => readKey(found, read, force),
        })),
        Result.match({
          onFailure: (error) => deliver({ _tag: "Failed", error }),
          onSuccess: (answer) =>
            Effect.gen(function*() {
              // A `no-store` answer takes away what the entry kept of it: never drawn again from there.
              for (const screenId of Option.toArray(Option.filter(page, () => bound()))) {
                yield* persistResource(found.route, address(url), screenId, read, name, answer.data, answer.keep)
              }
              yield* deliver({ _tag: "Ready", value: answer.data })
              yield* Effect.when(
                Effect.suspend(() => loadResource(binding, true, Option.none())),
                Effect.succeed(again && answer.source !== "network" && !force),
              )
            }),
        }),
      )
    const shipped = yield* awaitShipped(read.key, read.asked, found.route.id)
    if (!bound()) return
    yield* Arrival.match(shipped, {
      Failed: ({ error }) => deliver({ _tag: "Failed", error }),
      Missing: () => answered(true),
      Adopted: () => answered(false),
    })
  })

  // Encoding query arguments may suspend. Prepare all keys before publishing the
  // data that declares them. Read current resource states only inside the commit.
  const planBindings = Effect.fnUntraced(function*(owner: Owner, url: URL, page: Option.Option<ScreenId>, data: unknown, force: boolean) {
    const found = owner.found
    const entries = Object.entries(found.route.resourcesOf({ data, params: found.params, search: found.search }))
    const plan = yield* Effect.forEach(entries, ([name, resource]) =>
      Effect.map(resourceRead(found, url, name, resource), (read) => ({ name, read })))
    return {
      owner,
      apply(part: Part) {
        const rows = plan.map(({ name, read }) => {
          const same = owner.resources.get(name) === read.key
          const held = store.peek(read.key)
          const shown = Option.filter(Option.fromUndefinedOr(part.resources[name]), () => same)
          return { name, read, same, held, shown: Option.getOrElse(shown, () => shownAs(held)) }
        })
        const jobs = delivers ? rows.filter(({ same, held }) => force || (!same && !isFresh(held))).map(({ name, read, held }) =>
          loadResource({ found, url, page, name, read }, force || Option.isSome(held), Option.none())) : []
        if (owner.resources.size === rows.length && rows.every(({ same }) => same)) return { resources: part.resources, jobs }
        owner.resources.clear()
        for (const { name, read } of rows) owner.resources.set(name, read.key)
        return { resources: Object.fromEntries(rows.map(({ name, shown }) => [name, shown])), jobs }
      },
    } satisfies BindingUpdate
  })

  const startJobs = (jobs: ReadonlyArray<Effect.Effect<void>>) =>
    Effect.forEach(jobs, (job) => FiberSet.run(screenFibers, job), { discard: true })

  // No-store reads have no Store version. Their receipts order asynchronous
  // preparations for a mounted part, including a newer answer equal to its old data.
  const latestRead = new WeakMap<object, object>()
  const reconcileResources = Effect.fn("Router.reconcileResources")(function*(part: Part, url: URL, page: Option.Option<ScreenId>,
    data: unknown, force: boolean, receipt?: object) {
    for (const owner of Option.toArray(liveOwner(part))) {
      const binding = yield* planBindings(owner, url, page, data, force)
      yield* modify(({ screen }): Changed<ReadonlyArray<Effect.Effect<void>>> => {
        if (receipt && (latestRead.get(part.params) !== receipt || Option.isSome(store.peek(part.key)))) return [[], Option.none()]
        const current = Option.getOrUndefined(partAt(screen, owner.found, page))
        if (!current || mounted.get(current.params) !== owner || !Object.is(current.data, part.data)) return [[], Option.none()]
        const next = binding.apply(current)
        if (Object.is(current.data, data) && current.resources === next.resources) return [next.jobs, Option.none()]
        return [next.jobs, Option.map(withPart(screen, owner.found, page, (part) => ({ ...part, data, resources: next.resources })),
          (screen) => ({ screen }))]
      }, startJobs)
    }
  })

  const refreshResources = Effect.fn("Router.refreshResources")(function*() {
    const screen = now().screen
    const url = new URL(screen.href, backend.currentUrl())
    yield* Effect.forEach(layoutsOf(screen), (part) => reconcileResources(part, url, Option.none(), part.data, true), { discard: true })
    yield* Effect.forEach(Option.toArray(pageOf(screen)), (part) => reconcileResources(part, url, Option.some(part.screenId), part.data, true), { discard: true })
  })

  // Kept responses flow through the store subscription. A no-store response only
  // belongs to the match which asked for it and has no notification to deliver it.
  const acceptRead = Effect.fnUntraced(function*(found: Found, url: URL, page: Option.Option<ScreenId>, answer: CacheRead) {
    const key = dataKeyOf(found, url)
    if (answer.keep && Option.isSome(store.peek(key))) return
    for (const part of Option.toArray(partAt(now().screen, found, page))) {
      const receipt = {}
      latestRead.set(part.params, receipt)
      if (!Object.is(part.data, answer.data)) yield* reconcileResources(part, url, page, answer.data, false, receipt)
    }
  })

  /** Loads a screen's data again behind it, in the router's scope. */
  const revalidate = (found: Found, url: URL, screenId: ScreenId) =>
    read(found, url, Option.none(), true).pipe(
      Effect.tap(({ data, keep }) => persistData(found, url, screenId, dataKeyOf(found, url), data, keep)),
      Effect.flatMap((answer) => Effect.andThen(acceptRead(found, url, Option.some(screenId), answer),
        publishWith(({ screen }) => Option.map(Option.liftPredicate(screen, isScreen(screenId)), () => ({ source: "network" as const }))))),
      keepShown,
      Effect.catchCause(reportDrawFailure),
      Effect.forkIn(generation().scope),
    )

  return { startResources, bindResources, readyScreen, planBindings, startJobs, refreshResources, acceptRead, revalidate }
})

export type Resources<Services> = Effect.Success<ReturnType<typeof make<Services>>>
