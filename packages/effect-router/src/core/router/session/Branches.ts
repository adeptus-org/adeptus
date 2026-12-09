import { Array as Arr, Boolean as Bool, Context, Effect, Equal, Exit, Layer, MutableRef, Option, RcMap, Ref, Scope } from "effect"
import type { NavigationId } from "../../Ids"
import { runGuards } from "../../route/Route"
import type { GuardedRoute, MountedRoute } from "../../route/Route"
import { Lifetimes } from "./Generations"
import { Owners } from "./Owners"
import { ScreenState } from "../screen/Screens"
import { LastShown } from "../screen/Shown"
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

/** Where a guarded level's services live: one scope per level, under its parents',
 * held by every attempt, display, action and load that uses it. */
export const make = Effect.fnUntraced(function*<Services>(deps: {
  /** The app's services: what a branch's first guards start from. */
  readonly services: Context.Context<Services>
  /** What a server's render already acquired for the first screen. */
  readonly initialGuards: ReadonlyMap<MountedRoute, Context.Context<never>> | undefined
  readonly branchRegistry: Registry
}) {
  const { services, branchRegistry } = deps
  const { now } = yield* ScreenState
  const { generation } = yield* Lifetimes
  const { liveOwner } = yield* Owners
  const { shown } = yield* LastShown
  const guarded = new WeakMap<GuardedRoute, Context.Context<Services>>()
  const servicesFor = (at: Found) => guarded.get(at) ?? services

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
    const guardedUnder = (at: Found, parents: ReadonlyArray<Scope.Closeable>): Effect.Effect<ReadonlyArray<Scope.Closeable>> =>
      Effect.gen(function*() {
        const own = yield* Option.match(shownGuard(at, parents), {
          onNone: () => Scope.make(),
          onSome: (shown) => Effect.sync(() => reuse(at, shown.context, shown.scope)),
        })
        yield* RcMap.get(branchRegistry, own).pipe(Scope.provide(attempt))
        return [...parents, own]
      })
    /** The scopes a level's guards run under, its own last: its parents', and one
     * of its own if it has guards. */
    const scopesOf = (at: Found, parents: ReadonlyArray<Scope.Closeable>): Effect.Effect<ReadonlyArray<Scope.Closeable>> =>
      // What a server's render already acquired for the first screen is used as it is.
      Option.match(Option.filter(Option.fromNullishOr(deps.initialGuards?.get(at.route)), () => initial), {
        onSome: (context) => Effect.sync(() => reuse(at, Context.merge(services, context), parents)),
        onNone: () =>
          Bool.match(at.route.guards.length > 0, {
            onTrue: () => guardedUnder(at, parents),
            onFalse: () => Effect.succeed(parents),
          }),
      })
    yield* Effect.reduce(branch, (): ReadonlyArray<Scope.Closeable> => [], (parents, at) =>
      Effect.tap(scopesOf(at, parents), (parents) => Effect.sync(() => branches.set(at, parents))))
    return yield* runGuards(branch, url, services, (at) => reused.get(at),
      (at, context) => guarded.set(at, context),
      (at) => branchesOf(at).at(-1),
    ).pipe(Scope.provide(attempt))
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

  return { guarded, servicesFor, branchesOf, borrow, guardBranch, mountBranches }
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

/** This router's branches, as the navigations use them. */
export const guarding = <Services>(branches: Branches<Services>) =>
  Layer.succeed(Guarding, {
    guardBranch: branches.guardBranch,
    isGuarded: (at) => branches.guarded.has(at),
    branchesOf: branches.branchesOf,
    mountBranches: branches.mountBranches,
  })
