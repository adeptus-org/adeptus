import { Array as Arr, Boolean as Bool, Context, Effect, Exit, Option, Ref, Scope } from "effect"
import type { NavigationId, ScreenId } from "../../Ids"
import { authorize, buildLevel, runAtLevel } from "../../route/Branch"
import type { BranchOutcome, Stopped } from "../../route/Branch"
import * as BranchRecording from "./BranchRecording"
import { address } from "../reads/Addresses"
import { EngineConfig } from "../Config"
import { Lifetimes } from "./Generations"
import { Owners } from "./Owners"
import { ScreenState } from "../screen/Screens"
import { layoutsOf } from "../screen/State"
import { pageOf } from "../screen/Parts"
import { sameAddress, type MountedAddress } from "../screen/Matches"
import type { MountedProvider } from "../../route/BranchSpec"
import type { Found } from "../screen/State"
import { ProviderKey, Providers, type Lease } from "./Providers"
import { MatchHolds } from "./MatchHolds"

/** Where a level's services live, as the navigations, the loads and the actions use them. */
export interface Branches<Services> {
  /** Whether the level passed its guard and has its services. */
  readonly isOpen: (at: Found) => boolean
  /** The services a level's load, view or action runs with: its own and its parents'. */
  readonly servicesFor: (at: Found) => Context.Context<Services>
  /** A shared load, with its own abort signal and scope, borrowing its branch. */
  readonly runLoad: (
    at: Found,
    load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, unknown>,
  ) => Effect.Effect<unknown, unknown>
  /** The leases a level holds, outermost first. */
  readonly branchesOf: (at: Found) => ReadonlyArray<Lease>
  /** Holds the very instances leased while the scope lasts. */
  readonly borrow: (leases: ReadonlyArray<Lease>) => Effect.Effect<void, never, Scope.Scope>
  /** Guards and provides a navigation's branch, outermost first. */
  readonly openBranch: (
    branch: ReadonlyArray<Found>,
    url: URL,
    attempt: Scope.Scope,
    initial: boolean,
  ) => Effect.Effect<BranchOutcome<Services>>
  /** Guards and provides an action's branch, borrowing the displayed levels it shares. */
  readonly openAction: (
    branch: ReadonlyArray<MountedAddress>,
    url: URL,
    attempt: Scope.Scope,
  ) => Effect.Effect<BranchOutcome<Services>>
  /** Holds the levels of the screen a navigation drew in place of the display before,
   * unless another screen took its place since: a newer navigation's, or its failure. */
  readonly mountBranches: (leases: ReadonlyArray<Lease>, id: NavigationId, screenId: ScreenId) => Effect.Effect<void>
}

/** Where a level's services live: one scope per level, under its parents',
 * held by every attempt, display, action and load that uses it. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* <Services>(
  /** The app's services: what a branch's first guards start from. The one input that
   * is not a service: it is typed by the app's tree. */
  services: Context.Context<Services>,
) {
  const { acquire, borrow, retain } = yield* Providers
  const { server } = yield* EngineConfig
  const initialLevels = Option.map(server, (render) => render.given)
  const { now, lastShown } = yield* ScreenState
  const { generation } = yield* Lifetimes
  const { liveOwner } = yield* Owners
  const { hold, byMatch } = yield* MatchHolds
  const recording = yield* BranchRecording.make
  // Only levels that passed are visible to loads and commits. RcMap owns the
  // leases. This index only relates each match to what its Layer supplied.
  interface Level {
    readonly context: Context.Context<Services>
    readonly leases: ReadonlyArray<Lease>
  }
  // By the match's id: let go once nothing keeps the match (no attempt holds it, and
  // the screen does not show it).
  const levels = byMatch<Level>()
  const servicesFor = (at: Found) =>
    Option.match(levels.get(at), { onNone: () => services, onSome: (level) => level.context })
  const branchesOf = (at: Found) =>
    Option.match(levels.get(at), { onNone: (): ReadonlyArray<Lease> => [], onSome: (level) => level.leases })
  const isOpen = (at: Found) => Option.isSome(levels.get(at))
  /** A shared load owns its own abort signal and scope, and borrows its branch. */
  const runLoad = (at: Found, load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, unknown>) =>
    Effect.scoped(runAtLevel(servicesFor(at), Effect.flatMap(Effect.abortSignal, load)))

  /** Actions can borrow only a displayed instance. Off-screen submissions
   * have a private scope even if another action has the same address. */
  const displayed = (at: MountedAddress, parents: ReadonlyArray<Lease>) => {
    const screen = now().screen
    const parts = [...layoutsOf(screen), ...Option.toArray(pageOf(screen))]
    return Arr.findFirst(parts, (part) =>
      liveOwner(part).pipe(
        // An action matches its address anew: the level displayed for the same address
        // is its own, whichever visit mounted it.
        Option.filter((owner) => owner.found.route === at.route && sameAddress(part, at)),
        Option.flatMap((owner) => levels.get(owner.found)),
        Option.filter(
          ({ leases }) =>
            leases.length === parents.length + 1 && parents.every((parent, index) => parent === leases[index]),
        ),
        Option.flatMap((level) => Option.map(Arr.last(level.leases), (lease) => ({ lease, level }))),
      ),
    )
  }

  const provide = (parent: Level, at: MountedAddress, provider: MountedProvider, owner: Scope.Scope) =>
    Effect.gen(function* (): Effect.fn.Return<Level, Stopped, Scope.Scope> {
      const key = new ProviderKey(owner, at, (scope) =>
        Effect.gen(function* () {
          yield* Scope.addFinalizer(scope, recording.closed(at.route.id))
          return yield* recording.opening(at.route.id, parent.context, buildLevel(at, parent.context, provider, scope))
        }),
      )
      const lease = yield* acquire(key)
      const context = Context.merge(parent.context, lease.local)
      yield* Bool.match(lease.key === key, {
        onTrue: () => Effect.void,
        onFalse: () => recording.reused(at.route.id, parent.context, context),
      })
      return { context, leases: [...parent.leases, lease] }
    })

  const forNavigation = (parent: Level, at: MountedAddress, provider: MountedProvider) =>
    provide(
      parent,
      at,
      provider,
      Option.match(Arr.last(parent.leases), {
        onNone: () => generation().scope,
        onSome: (lease) => lease.scope,
      }),
    )

  const forAction = (parent: Level, at: MountedAddress, provider: MountedProvider) =>
    Option.match(displayed(at, parent.leases), {
      onSome: ({ lease, level }) =>
        Effect.gen(function* () {
          yield* retain(lease)
          yield* recording.reused(at.route.id, parent.context, level.context)
          return level
        }),
      onNone: () => Effect.flatMap(Effect.scope, (scope) => provide(parent, at, provider, scope)),
    })

  /** The guard runs before even looking up an existing provider. A request
   * rendered on the server already authorized and acquired each level once. */
  const open = Effect.fn("Route.openBranch", { captureStackTrace: false })(function* (
    install: typeof forNavigation,
    branch: ReadonlyArray<MountedAddress>,
    url: URL,
    attempt: Scope.Scope,
    initial: boolean,
  ) {
    const href = address(url)
    const first = Option.filter(initialLevels, () => initial)
    const step = (parent: Level, at: MountedAddress) => {
      const provided = Option.flatMap(first, (given) => Option.fromUndefinedOr(given.get(at.route)))
      const next = Option.match(provided, {
        onSome: (context) =>
          Effect.gen(function* () {
            const merged = Context.merge(services, context)
            yield* Option.match(at.route.guard, {
              onNone: () => Effect.void,
              onSome: () => recording.authorizedOnServer(at.route.id, href),
            })
            yield* Option.match(at.route.provides, {
              onNone: () => Effect.void,
              onSome: () => recording.reused(at.route.id, parent.context, merged),
            })
            return { context: merged, leases: parent.leases }
          }),
        onNone: () =>
          Effect.gen(function* () {
            yield* Option.match(at.route.guard, {
              onNone: () => Effect.void,
              onSome: (guard) => recording.checking(at.route.id, href, authorize(at, url, parent.context, guard)),
            })
            return yield* Option.match(at.route.provides, {
              onNone: () => Effect.succeed(parent),
              onSome: (provider) => install(parent, at, provider),
            })
          }),
      })
      // The attempt keeps the match until it ends; the screen, once it shows it.
      return Effect.andThen(
        hold(at, attempt),
        Effect.tap(next, (level) => Effect.sync(() => levels.set(at, level))),
      )
    }
    return yield* Effect.reduce(branch, (): Level => ({ context: services, leases: [] }), step).pipe(
      Effect.match({
        onSuccess: ({ context }): BranchOutcome<Services> => ({ _tag: "Open", context }),
        onFailure: (stopped) => stopped,
      }),
      Scope.provide(attempt),
    )
  })

  const openBranch = (branch: ReadonlyArray<Found>, url: URL, attempt: Scope.Scope, initial: boolean) =>
    open(forNavigation, branch, url, attempt, initial)
  const openAction = (branch: ReadonlyArray<MountedAddress>, url: URL, attempt: Scope.Scope) =>
    open(forAction, branch, url, attempt, false)

  const closing = (scope: Option.Option<Scope.Closeable>, exit: Exit.Exit<unknown, unknown>) =>
    Option.match(scope, { onNone: () => Effect.void, onSome: (scope) => Scope.close(scope, exit) })

  // Acquire the next display's services before releasing the previous display.
  // RcMap removes each resource when its last attempt, display, action or load ends.
  const mountBranches = (leases: ReadonlyArray<Lease>, id: NavigationId, screenId: ScreenId) =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        const owner = generation()
        const next = yield* Arr.match(leases, {
          onEmpty: () => Effect.succeedNone,
          onNonEmpty: (leases) =>
            Effect.gen(function* () {
              const next = yield* Scope.fork(owner.scope, "sequential")
              yield* borrow(leases).pipe(
                Scope.provide(next),
                Effect.onError((cause) => Scope.close(next, Exit.failCause(cause))),
              )
              return Option.some(next)
            }),
        })
        const latest = yield* lastShown
        const mine = generation() === owner && id === latest && now().screen.screenId === screenId
        yield* Bool.match(mine, {
          onFalse: () => closing(next, Exit.interrupt()),
          onTrue: () => Effect.flatMap(Ref.getAndSet(owner.display, next), (previous) => closing(previous, Exit.void)),
        })
      }),
    )

  const branches: Branches<Services> = {
    isOpen,
    servicesFor,
    runLoad,
    branchesOf,
    borrow,
    openBranch,
    openAction,
    mountBranches,
  }
  return branches
})

/** Branch access as the navigations see it, apart from the app's services: whether
 * it opens, where it leads instead or why it is refused, and the levels it mounts. Each
 * consumer borrows the services of its own level. */
export class BranchAccess
  extends /*#__PURE__*/ Context.Service<
    BranchAccess,
    {
      readonly openBranch: (
        branch: ReadonlyArray<Found>,
        url: URL,
        attempt: Scope.Scope,
        initial: boolean,
      ) => Effect.Effect<BranchOutcome>
      readonly isOpen: (at: Found) => boolean
      readonly branchesOf: (at: Found) => ReadonlyArray<Lease>
      readonly mountBranches: (
        leases: ReadonlyArray<Lease>,
        id: NavigationId,
        screenId: ScreenId,
      ) => Effect.Effect<void>
    }
  >()("adeptus/router/BranchAccess") {}

/** A branch's services as the loads see them, apart from the app's: a level's load run
 * with what its Layers provide, and the scopes a load borrows until it ends. */
export class BranchServices
  extends /*#__PURE__*/ Context.Service<
    BranchServices,
    {
      readonly runLoad: (
        at: Found,
        load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, unknown>,
      ) => Effect.Effect<unknown, unknown>
      readonly branchesOf: (at: Found) => ReadonlyArray<Lease>
      readonly borrow: (leases: ReadonlyArray<Lease>) => Effect.Effect<void, never, Scope.Scope>
    }
  >()("adeptus/router/BranchServices") {}

/** This router's branches, as the navigations and the loads use them. */
export const piece = <Services>(branches: Branches<Services>) =>
  Effect.succeed(
    Context.make(BranchAccess, {
      openBranch: branches.openBranch,
      isOpen: branches.isOpen,
      branchesOf: branches.branchesOf,
      mountBranches: branches.mountBranches,
    }).pipe(
      Context.add(BranchServices, {
        runLoad: branches.runLoad,
        branchesOf: branches.branchesOf,
        borrow: branches.borrow,
      }),
    ),
  )
