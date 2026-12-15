import { Boolean as Bool, Cause, Context, Effect, Layer, Option, Schema, Scope } from "effect"
import { appServices } from "../effect/services"
import type { MountedGuard, MountedProvider } from "./BranchSpec"
import { Redirect, type RedirectStatus } from "./Redirect"
import type { Values } from "./Schemas"
import type { MountedRoute } from "./Shapes"

const BranchPhase = /*#__PURE__*/ Schema.Literals(["guard", "provides"])
type BranchPhase = typeof BranchPhase.Type

/** Opening a branch yields the assembled Context, a redirect, or a refusal
 * attributed to the level whose guard or Layer failed. */
export type BranchOutcome<Services = never> =
  | { readonly _tag: "Open"; readonly context: Context.Context<Services> }
  | { readonly _tag: "Redirect"; readonly href: string; readonly status: RedirectStatus; readonly at: MountedRoute }
  | {
      readonly _tag: "Refused"
      readonly phase: BranchPhase
      readonly at: MountedRoute
      readonly cause: Cause.Cause<unknown>
    }

/** One matched level with its address decoded. */
export interface BranchMatch {
  readonly route: MountedRoute
  readonly params: Values
  readonly search: Values
}

export type Stopped = Exclude<BranchOutcome, { readonly _tag: "Open" }>

/** A mounted tree is heterogeneous. This is the boundary where its checked
 * requirements (app plus ancestors) meet the services assembled so far. */
export const runAtLevel = <Services, A, E>(context: Context.Context<Services>, work: Effect.Effect<A, E, unknown>) =>
  Effect.provide(work as Effect.Effect<A, E, Services | Scope.Scope>, context)

const inLevel = <Services, A>(
  phase: BranchPhase,
  at: BranchMatch,
  context: Context.Context<Services>,
  run: Effect.Effect<A, unknown, unknown>,
) =>
  runAtLevel(context, run).pipe(
    Effect.catchCause((cause) =>
      Bool.match(Cause.hasInterruptsOnly(cause), {
        onTrue: () => Effect.interrupt,
        onFalse: () => Effect.fail(stopped(phase, at.route, cause)),
      }),
    ),
  )

/** A guard borrows the attempt's scope. It never acquires the level's Layer. */
export const authorize = <Services>(
  at: BranchMatch,
  url: URL,
  context: Context.Context<Services>,
  guard: MountedGuard,
) =>
  inLevel(
    "guard",
    at,
    context,
    Effect.suspend(() => guard({ url, params: at.params, search: at.search })),
  )

/** Build once per owner. Services from the parent arrive via Context. The
 * memo map is local to this level so another owner cannot share its resources. */
export const buildLevel = <Services>(
  at: BranchMatch,
  parent: Context.Context<Services>,
  provider: MountedProvider,
  scope: Scope.Scope,
) =>
  inLevel(
    "provides",
    at,
    parent,
    Effect.gen(function* () {
      const layer = provider({ params: at.params })
      const memo = yield* Layer.makeMemoMap
      const local = yield* Layer.buildWithMemoMap(layer, memo, scope)
      return appServices(local)
    }),
  )

/** SSR and direct submissions each own a new request scope. The renderer
 * passes these contexts to its first screen, avoiding a second acquisition. */
export const openRequestBranch = /*#__PURE__*/ Effect.fn("Route.openRequestBranch", { captureStackTrace: false })(
  function* <Services>(branch: ReadonlyArray<BranchMatch>, url: URL, start: Context.Context<Services>) {
    const scope = yield* Effect.scope
    const given = new Map<MountedRoute, Context.Context<Services>>()
    const outcome = yield* Effect.reduce(
      branch,
      () => start,
      (parent, at) =>
        Effect.gen(function* () {
          yield* Option.match(at.route.guard, {
            onNone: () => Effect.void,
            onSome: (guard) => authorize(at, url, parent, guard),
          })
          const context = yield* Option.match(at.route.provides, {
            onNone: () => Effect.succeed(parent),
            onSome: (provider) =>
              Effect.map(buildLevel(at, parent, provider, scope), (local) => Context.merge(parent, local)),
          })
          given.set(at.route, context)
          return context
        }),
    ).pipe(
      Effect.match({
        onSuccess: (context): BranchOutcome<Services> => ({ _tag: "Open", context }),
        onFailure: (stopped) => stopped,
      }),
    )
    return { outcome, given }
  },
)

/** Guards and Layer acquisitions can both redirect or refuse entry. */
const stopped = (phase: BranchPhase, at: MountedRoute, cause: Cause.Cause<unknown>): Stopped =>
  Option.match(Option.filter(Cause.findErrorOption(cause), Schema.is(Redirect)), {
    onSome: (redirect) => ({ _tag: "Redirect", href: redirect.href, status: redirect.status, at }),
    onNone: () => ({ _tag: "Refused", phase, at, cause }),
  })
