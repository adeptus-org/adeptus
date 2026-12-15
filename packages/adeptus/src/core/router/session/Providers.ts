import { Boolean as Bool, Context, Effect, Equal, Fiber, Hash, Option, RcMap, Scope } from "effect"
import type { BranchMatch, Stopped } from "../../route/Branch"
import { sameAddress } from "../screen/Matches"
import * as Wiring from "../../effect/Wiring"

/** The parent is either the session scope or the concrete parent provider.
 * Two concurrent navigations can share this Layer before either has committed. */
export class ProviderKey implements Equal.Equal {
  constructor(
    readonly parent: Scope.Scope,
    readonly match: BranchMatch,
    readonly build: (scope: Scope.Scope) => Effect.Effect<Context.Context<never>, Stopped, Scope.Scope>,
  ) {}

  [Equal.symbol](other: Equal.Equal): boolean {
    return (
      other instanceof ProviderKey &&
      this.parent === other.parent &&
      this.match.route === other.match.route &&
      sameAddress(this.match, other.match)
    )
  }

  [Hash.symbol](): number {
    return Hash.combine(Hash.string(this.match.route.id), Hash.hash(this.match.params))
  }
}

/** Display, navigation and load references determine which instance a new
 * navigation can join. An action can keep an instance alive after unmount
 * without making that retired instance available to a later navigation. */
export interface Lease {
  readonly key: ProviderKey
  readonly id: symbol
  readonly scope: Scope.Scope
  readonly local: Context.Context<never>
}

/** Where the services of the branches' levels live, shared by every attempt, display,
 * action and load that holds them. */
export interface Registry {
  /** The level's services, built once for its parent and params: joined by whoever
   * asks while it is held. */
  readonly acquire: (key: ProviderKey) => Effect.Effect<Lease, Stopped, Scope.Scope>
  /** Holds an instance a display still has, for as long as the scope lasts; interrupted
   * if it was released meanwhile. */
  readonly retain: (lease: Lease) => Effect.Effect<void, never, Scope.Scope>
  /** Holds the very instances leased, never one built for the same params after them:
   * interrupted if any of them was released or replaced. */
  readonly borrow: (leases: ReadonlyArray<Lease>) => Effect.Effect<void, never, Scope.Scope>
}

const make: Effect.Effect<Registry, never, Scope.Scope> = /*#__PURE__*/ Effect.gen(function* () {
  // RcMap owns the scope. A fresh symbol distinguishes two instances even
  // while their empty scopes are structurally equal.
  const retained = yield* RcMap.make({ lookup: (_id: symbol) => Effect.scope })
  const active = yield* RcMap.make({
    lookup: (key: ProviderKey) =>
      Effect.gen(function* () {
        const id = Symbol(key.match.route.id)
        const scope = yield* RcMap.get(retained, id)
        // Publish the identity separately from the potentially slow acquisition.
        // Only callers acquiring the Layer wait for it. Late readers reject a different
        // instance immediately, even while its construction is blocked.
        const ready = yield* Effect.forkScoped(
          Effect.map(key.build(scope), (local) => ({ key, id, scope, local })),
          { startImmediately: true },
        )
        return { id, ready }
      }),
  })
  const acquire = (key: ProviderKey) => Effect.flatMap(RcMap.get(active, key), (entry) => Fiber.join(entry.ready))
  const retain = (lease: Lease) =>
    Effect.flatMap(
      RcMap.getOption(retained, lease.id),
      Option.match({ onNone: () => Effect.interrupt, onSome: () => Effect.void }),
    )
  // A late reader may borrow the original instance only. Never recreate a
  // retired Layer or silently switch to its replacement with the same params.
  const borrow = (leases: ReadonlyArray<Lease>) =>
    Effect.forEach(
      leases,
      (lease) =>
        RcMap.getOption(active, lease.key).pipe(
          Effect.flatMap((current) =>
            Bool.match(
              Option.exists(current, (value) => value.id === lease.id),
              {
                onTrue: () => Effect.void,
                onFalse: () => Effect.interrupt,
              },
            ),
          ),
        ),
      { discard: true },
    )
  return { acquire, retain, borrow }
})

export class Providers extends /*#__PURE__*/ Context.Service<Providers, Registry>()("adeptus/router/Providers") {}

/** Built before the router's generations so it closes after their requests. */
export const piece = /*#__PURE__*/ Wiring.piece(Providers, make)

/** The piece made alone, as a Layer. */
export const layer = /*#__PURE__*/ Wiring.layer(piece)
