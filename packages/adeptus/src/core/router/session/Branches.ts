import { Array as Arr, Boolean as Bool, Context, Effect, Equal, Exit, Layer, MutableRef, Option, RcMap, Ref, Scope } from "effect"
import type { NavigationId } from "../../Ids"
import { guardLevel } from "../../route/Guards"
import type { GuardedRoute } from "../../route/Route"
import * as GuardRecording from "./GuardRecording"
import { address } from "../reads/Addresses"
import { EngineConfig } from "../Config"
import { Lifetimes } from "./Generations"
import { Owners } from "./Owners"
import { ScreenState } from "../screen/Screens"
import type { GuardOutcome } from "../../route/Guards"
import { layoutsOf } from "../screen/State"
import type { Found } from "../screen/State"

/** The scopes of guarded levels, each held while anything uses it and closed with its
 * last user. Made before the router's generations, so it is closed after them. */
export const registry = RcMap.make({
  lookup: (branch: Scope.Closeable) => Effect.acquireRelease(
    Effect.suspend(() => Bool.match(branch.state._tag === "Closed", { onTrue: () => Effect.interrupt, onFalse: () => Effect.succeed(branch) })),
    (scope, exit) => Scope.close(scope, exit),
  ),
})

export type Registry = Effect.Success<typeof registry>

/** The router's registry of guarded scopes. */
export class BranchRegistry extends Context.Service<BranchRegistry, Registry>()("adeptus/router/BranchRegistry") {}

/** Built before the router's generations, so it is closed after them. */
export const registryLayer = Layer.effect(BranchRegistry, registry)

/** Where a guarded level's services live: one scope per level, under its parents',
 * held by every attempt, display, action and load that uses it. */
export const make = Effect.fnUntraced(function*<Services>(
  /** The app's services: what a branch's first guards start from. The one input that
   * is not a service: it is typed by the app's tree. */
  services: Context.Context<Services>,
) {
  const branchRegistry = yield* BranchRegistry
  const { server } = yield* EngineConfig
  const initialGuards = Option.map(server, render => render.given)
  const { now, shown } = yield* ScreenState
  const { generation } = yield* Lifetimes
  const { liveOwner } = yield* Owners
  const recording = yield* GuardRecording.make
  // Only levels that passed are visible to loads and commits. RcMap owns the
  // leases. This index only relates each match to what its guards supplied.
  interface Level {
    readonly context: Context.Context<Services>
    readonly leases: ReadonlyArray<Scope.Closeable>
  }
  const levels = new WeakMap<GuardedRoute, Level>()
  const servicesFor = (at: Found) => levels.get(at)?.context ?? services
  const branchesOf = (at: GuardedRoute) => levels.get(at)?.leases ?? []
  const isGuarded = (at: GuardedRoute) => levels.has(at)
  /** A level's load, in a scope of its own closed when it ends, with an abort signal
   * for it and what its branch's guards gave. The one place the loader's erased
   * requirements meet their services: the tree typed each loader by the app's services
   * and by what the guards above it add, and those are the ones given here. */
  const runLoad = (at: Found, load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, unknown>) =>
    Effect.scoped(Effect.flatMap(Effect.abortSignal, (signal) =>
      load(signal) as Effect.Effect<unknown, unknown, Services | Scope.Scope>).pipe(Effect.provide(servicesFor(at))))

  const borrow = (leases: ReadonlyArray<Scope.Closeable>) =>
    Effect.forEach(leases, (scope) => RcMap.get(branchRegistry, scope), { discard: true })

  /** A guarded level the screen already shows under the same parents: its scope
   * and what its guards gave are used again, the guards not run. */
  const shownGuard = (at: Found, parents: ReadonlyArray<Scope.Closeable>) =>
    Arr.findFirst(layoutsOf(now().screen), (layout) =>
      liveOwner(layout).pipe(
        Option.filter((owner) =>
          owner.found.route === at.route && Equal.equals(layout.params, at.params) && Equal.equals(layout.search, at.search)
        ),
        Option.flatMap(owner => Option.fromUndefinedOr(levels.get(owner.found))),
        Option.filter(({ leases }) =>
          leases.length === parents.length + 1 && parents.every((parent, i) => parent === leases[i])),
        Option.flatMap(level => Option.map(Arr.last(level.leases), scope => ({ scope, level }))),
      ))

  /** Lease each scope as its guards are reached. A refusal or redirect ends the
   * traversal before any children acquire a scope. */
  const guardBranch = Effect.fn("Route.runGuards")(function*(branch: ReadonlyArray<Found>, url: URL, attempt: Scope.Scope, initial: boolean) {
    const href = address(url)
    const first = Option.filter(initialGuards, () => initial)
    const step = (parent: Level, at: Found) => {
      const reuse = (level: Level) => Effect.as(recording.reused(at.route.id, href, parent.context, level.context), level)
      const open = Effect.fnUntraced(function*() {
        const scope = yield* Scope.make()
        yield* Scope.addFinalizer(scope, recording.closed(at.route.id))
        yield* RcMap.get(branchRegistry, scope)
        const context = yield* recording.opening(at.route.id, href, parent.context,
          guardLevel(at, url, parent.context, scope))
        return { context, leases: [...parent.leases, scope] }
      })
      const guarded = () => Option.match(shownGuard(at, parent.leases), {
        onNone: open,
        onSome: ({ scope, level }) => Effect.andThen(RcMap.get(branchRegistry, scope), reuse(level)),
      })
      // A server's render already acquired each level in the request's scope.
      const provided = Option.flatMap(first, given => Option.fromUndefinedOr(given.get(at.route)))
      const next = Option.match(provided, {
        onSome: context => {
          const level = { context: Context.merge(services, context), leases: parent.leases }
          return Bool.match(at.route.guards.length > 0, { onTrue: () => reuse(level), onFalse: () => Effect.succeed(level) })
        },
        onNone: () => Bool.match(at.route.guards.length > 0, { onTrue: guarded, onFalse: () => Effect.succeed(parent) }),
      })
      return Effect.tap(next, level => Effect.sync(() => levels.set(at, level)))
    }
    return yield* Effect.reduce(branch, (): Level => ({ context: services, leases: [] }), step).pipe(
      Effect.match({
        onSuccess: ({ context }): GuardOutcome<Services> => ({ _tag: "Open", context }),
        onFailure: stopped => stopped,
      }),
      Scope.provide(attempt),
    )
  })

  const closing = (scope: Option.Option<Scope.Closeable>, exit: Exit.Exit<unknown, unknown>) =>
    Option.match(scope, { onNone: () => Effect.void, onSome: (scope) => Scope.close(scope, exit) })

  // Acquire the next display's services before releasing the previous display.
  // RcMap removes each resource when its last attempt, display, action or load ends.
  const mountBranches = (leases: ReadonlyArray<Scope.Closeable>, id: NavigationId) => Effect.uninterruptible(Effect.gen(function*() {
    const owner = generation()
    const next = yield* Arr.match(leases, {
      onEmpty: () => Effect.succeedNone,
      onNonEmpty: (leases) =>
        Effect.gen(function*() {
          const next = yield* Scope.fork(owner.scope, "sequential")
          yield* borrow(leases).pipe(Scope.provide(next), Effect.onError((cause) => Scope.close(next, Exit.failCause(cause))))
          return Option.some(next)
        }),
    })
    const mine = generation() === owner && id === (yield* Ref.get(shown))
    yield* Bool.match(mine, {
      onFalse: () => closing(next, Exit.interrupt()),
      onTrue: () => closing(MutableRef.getAndSet(owner.display, next), Exit.void),
    })
  }))

  return { isGuarded, servicesFor, runLoad, branchesOf, borrow, guardBranch, mountBranches }
})

export type Branches<Services> = Effect.Success<ReturnType<typeof make<Services>>>

/** A branch's guards as the navigations see them, apart from the app's services: whether
 * it opens, where it leads instead or why it is refused, and the levels it mounts. What
 * the guards gave stays with the branch: only the actions run with it. */
export class Guarding extends Context.Service<Guarding, {
  readonly guardBranch: (branch: ReadonlyArray<Found>, url: URL, attempt: Scope.Scope, initial: boolean) => Effect.Effect<GuardOutcome>
  readonly isGuarded: (at: GuardedRoute) => boolean
  readonly branchesOf: (at: GuardedRoute) => ReadonlyArray<Scope.Closeable>
  readonly mountBranches: (leases: ReadonlyArray<Scope.Closeable>, id: NavigationId) => Effect.Effect<void>
}>()("adeptus/router/Guarding") {}

/** A branch's services as the loads see them, apart from the app's: a level's load run
 * with what its guards gave, and the guarded scopes a load borrows until it ends. */
export class BranchServices extends Context.Service<BranchServices, {
  readonly runLoad: (at: Found, load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, unknown>) => Effect.Effect<unknown, unknown>
  readonly branchesOf: (at: GuardedRoute) => ReadonlyArray<Scope.Closeable>
  readonly borrow: (leases: ReadonlyArray<Scope.Closeable>) => Effect.Effect<void, never, Scope.Scope>
}>()("adeptus/router/BranchServices") {}

/** This router's branches, as the navigations and the loads use them. */
export const guarding = <Services>(branches: Branches<Services>) =>
  Layer.mergeAll(
    Layer.succeed(Guarding, {
      guardBranch: branches.guardBranch,
      isGuarded: branches.isGuarded,
      branchesOf: branches.branchesOf,
      mountBranches: branches.mountBranches,
    }),
    Layer.succeed(BranchServices, {
      runLoad: branches.runLoad,
      branchesOf: branches.branchesOf,
      borrow: branches.borrow,
    }),
  )
