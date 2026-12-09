import { Array as Arr, Boolean as Bool, Context, Effect, Equal, Exit, MutableRef, Option, RcMap, Ref, Scope } from "effect"
import type { NavigationId } from "../Ids"
import { runGuards } from "../Route"
import type { GuardedRoute, MountedRoute } from "../Route"
import { unsafeCoerce } from "../coerce"
import type { Generation } from "./Generations"
import type { Owner } from "./Owners"
import { layoutsOf } from "./State"
import type { Found, State } from "./State"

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
  readonly now: () => State
  readonly generation: () => Generation
  readonly liveOwner: (part: { readonly params: object }) => Option.Option<Owner>
  /** The last navigation to take the screen. */
  readonly shown: Ref.Ref<number>
  readonly branchRegistry: Registry
}) {
  const { services, now, generation, liveOwner, shown, branchRegistry } = deps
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
    const reused = new Map<GuardedRoute, Context.Context<never>>()
    const reuse = <A>(at: Found, context: Context.Context<never>, then: A) => {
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
        onSome: (context) => Effect.sync(() => reuse(at, context, parents)),
        onNone: () =>
          Bool.match(at.route.guards.length > 0, {
            onTrue: () => guardedUnder(at, parents),
            onFalse: () => Effect.succeed(parents),
          }),
      })
    yield* Effect.reduce(branch, (): ReadonlyArray<Scope.Closeable> => [], (parents, at) =>
      Effect.tap(scopesOf(at, parents), (parents) => Effect.sync(() => branches.set(at, parents))))
    return yield* runGuards(branch, url, services, (at) => reused.get(at),
      (at, context) => guarded.set(at, unsafeCoerce<Context.Context<Services>>(context)),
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
