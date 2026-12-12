import { Array as Arr, Boolean as Bool, Clock, Context, Effect, Equal, Exit, Layer, MutableRef, Option, RcMap, Ref, Scope } from "effect"
import type { NavigationId } from "../../Ids"
import { runGuards } from "../../route/Route"
import type { GuardedRoute } from "../../route/Route"
import { JournalWriter } from "../../journal/Writer"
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
export class BranchRegistry extends Context.Service<BranchRegistry, Registry>()("effect-router/router/BranchRegistry") {}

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
  const { initialGuards } = yield* EngineConfig
  const { now, shown } = yield* ScreenState
  const { generation } = yield* Lifetimes
  const { liveOwner } = yield* Owners
  const journal = yield* JournalWriter
  const guarded = new WeakMap<GuardedRoute, Context.Context<Services>>()
  const servicesFor = (at: Found) => guarded.get(at) ?? services
  /** A level's load, in a scope of its own closed when it ends, with an abort signal
   * for it and what its branch's guards gave. The one place the loader's erased
   * requirements meet their services: the tree typed each loader by the app's services
   * and by what the guards above it add, and those are the ones given here. */
  const runLoad = (at: Found, load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, unknown>) =>
    Effect.scoped(Effect.flatMap(Effect.abortSignal, (signal) =>
      load(signal) as Effect.Effect<unknown, unknown, Services | Scope.Scope>).pipe(Effect.provide(servicesFor(at))))

  const branches = new WeakMap<GuardedRoute, ReadonlyArray<Scope.Closeable>>()
  const branchesOf = (at: GuardedRoute) => branches.get(at) ?? []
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
        Option.filter((owner) => {
          const prior = branchesOf(owner.found)
          return prior.length === parents.length + 1 && parents.every((parent, i) => parent === prior[i])
        }),
        Option.flatMap((owner) =>
          Option.map(Arr.last(branchesOf(owner.found)), (scope) => ({ scope, context: servicesFor(owner.found) }))
        ),
      ))

  const guardBranch = Effect.fnUntraced(function*(branch: ReadonlyArray<Found>, url: URL, attempt: Scope.Scope, initial: boolean) {
    const reused = new Map<GuardedRoute, Context.Context<Services>>()
    const reuse = <A>(at: Found, context: Context.Context<Services>, then: A) => {
      reused.set(at, context)
      return then
    }
    /** A guarded level's own scope, held by this attempt, under its parents'. Reused
     * only under the same parent services: two concurrent attempts for a fresh match
     * get independent scopes. */
    const newlyOpened = new Set<GuardedRoute>()
    const guardedUnder = (at: Found, parents: ReadonlyArray<Scope.Closeable>): Effect.Effect<ReadonlyArray<Scope.Closeable>> =>
      Effect.gen(function*() {
        const own = yield* Option.match(shownGuard(at, parents), {
          onNone: () =>
            Effect.gen(function*() {
              const created = yield* Scope.make()
              newlyOpened.add(at)
              yield* Scope.addFinalizer(created, journal.write({ _tag: "ScopeChanged", route: at.route.id, action: "closed" }))
              return created
            }),
          onSome: (shown) => Effect.sync(() => reuse(at, shown.context, shown.scope)),
        })
        yield* RcMap.get(branchRegistry, own).pipe(Scope.provide(attempt))
        return [...parents, own]
      })
    /** The scopes a level's guards run under, its own last: its parents', and one
     * of its own if it has guards. */
    const scopesOf = (at: Found, parents: ReadonlyArray<Scope.Closeable>): Effect.Effect<ReadonlyArray<Scope.Closeable>> =>
      // What a server's render already acquired for the first screen is used as it is.
      Option.match(Option.filter(Option.flatMap(initialGuards, (given) => Option.fromUndefinedOr(given.get(at.route))), () => initial), {
        onSome: (context) => Effect.sync(() => reuse(at, Context.merge(services, context), parents)),
        onNone: () =>
          Bool.match(at.route.guards.length > 0, {
            onTrue: () => guardedUnder(at, parents),
            onFalse: () => Effect.succeed(parents),
          }),
      })
    yield* Effect.reduce(branch, (): ReadonlyArray<Scope.Closeable> => [], (parents, at) =>
      Effect.tap(scopesOf(at, parents), (parents) => Effect.sync(() => branches.set(at, parents))))
    const guardsStart = yield* Clock.currentTimeMillis
    const outcome = yield* runGuards(branch, url, services, (at) => reused.get(at),
      (at, context) => guarded.set(at, context),
      (at) => branchesOf(at).at(-1),
    ).pipe(Scope.provide(attempt))
    const guardsMillis = Math.max(0, (yield* Clock.currentTimeMillis) - guardsStart)
    const href = address(url)
    const guardedLevels = branch.filter((at) => at.route.guards.length > 0)
    if (guardedLevels.length > 0) {
      let prevKeys = new Set<string>(Array.from(services.mapUnsafe.keys()))
      for (const at of guardedLevels) {
        const levelCtx = guarded.get(at)
        const added = levelCtx !== undefined
          ? Array.from(levelCtx.mapUnsafe.keys()).filter((k) => !prevKeys.has(k))
          : []
        if (levelCtx !== undefined) prevKeys = new Set<string>(Array.from(levelCtx.mapUnsafe.keys()))
        const action = Bool.match(newlyOpened.has(at), { onTrue: () => "opened" as const, onFalse: () => "reused" as const })
        yield* journal.write({
          _tag: "ScopeChanged",
          route: at.route.id,
          action,
          ...(action === "opened" ? { millis: guardsMillis } : {}),
          ...(added.length > 0 ? { services: added } : {}),
        })
      }
      if (outcome._tag === "Open") {
        for (const at of guardedLevels) {
          yield* journal.write({ _tag: "GuardEvaluated", route: at.route.id, href, outcome: reused.has(at) ? "reused" : "allow" })
        }
      } else if (outcome._tag === "Redirect") {
        yield* journal.write({ _tag: "GuardEvaluated", route: outcome.at.id, href, outcome: "redirect", target: outcome.href })
      } else {
        yield* journal.write({ _tag: "GuardEvaluated", route: outcome.at.id, href, outcome: "refuse" })
      }
    }
    return outcome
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

  return { guarded, servicesFor, runLoad, branchesOf, borrow, guardBranch, mountBranches }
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
}>()("effect-router/router/Guarding") {}

/** A branch's services as the loads see them, apart from the app's: a level's load run
 * with what its guards gave, and the guarded scopes a load borrows until it ends. */
export class BranchServices extends Context.Service<BranchServices, {
  readonly runLoad: (at: Found, load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, unknown>) => Effect.Effect<unknown, unknown>
  readonly branchesOf: (at: GuardedRoute) => ReadonlyArray<Scope.Closeable>
  readonly borrow: (leases: ReadonlyArray<Scope.Closeable>) => Effect.Effect<void, never, Scope.Scope>
}>()("effect-router/router/BranchServices") {}

/** This router's branches, as the navigations and the loads use them. */
export const guarding = <Services>(branches: Branches<Services>) =>
  Layer.mergeAll(
    Layer.succeed(Guarding, {
      guardBranch: branches.guardBranch,
      isGuarded: (at) => branches.guarded.has(at),
      branchesOf: branches.branchesOf,
      mountBranches: branches.mountBranches,
    }),
    Layer.succeed(BranchServices, {
      runLoad: branches.runLoad,
      branchesOf: branches.branchesOf,
      borrow: branches.borrow,
    }),
  )
