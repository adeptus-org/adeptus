import {
  Boolean as Bool,
  Cause,
  Deferred,
  Effect,
  Exit,
  FiberSet,
  Match as Matching,
  MutableRef,
  Option,
  Ref,
  Scope,
} from "effect"
import { fromPorts } from "../../store/Store"
import type { NavigationId, ScreenId } from "../../Ids"
import { Navigation } from "../../../navigation/Navigation"
import type { Decision, NavigationRequest } from "../../../navigation/Navigation"
import { matchChain } from "../../route/Route"
import type { MountedRoute } from "../../route/Route"
import { pathOf } from "../reads/Addresses"
import * as Arrivals from "./Arrivals"
import type * as Availability from "../reads/Availability"
import * as BranchReads from "../reads/BranchReads"
import type * as Branches from "../session/Branches"
import * as Commits from "./Commits"
import * as Destinations from "./Destinations"
import * as Drawing from "../screen/Drawing"
import type * as EntryRetention from "../history/EntryRetention"
import type * as Following from "../resources/Following"
import { owned } from "../session/Generations"
import type { Generation } from "../session/Generations"
import { release } from "./Holds"
import type * as Loads from "../reads/Loads"
import type { LevelRead } from "../reads/Loads"
import * as Moves from "./Moves"
import type * as Operations from "./Operations"
import * as Redirects from "./Redirects"
import type * as Resources from "../resources/Resources"
import type * as Runs from "../actions/Runs"
import type * as Screens from "../screen/Screens"
import type * as Shipped from "../firstscreen/Shipped"
import * as Underway from "./Underway"

// The one authority over navigations: which attempt is still current, when one is
// cancelled, and when its screen is published. Every other module is a capability it
// uses: drawing (`Drawing`), committing (`Commits`), a destination's guards
// (`Destinations`) and its arrival (`Arrivals`), redirects (`Redirects`) and the
// history's moves (`Moves`).

/** What a decision the router made for itself goes on to: its drawing, if it commits. */
export const rendering = (decided: Decision): Effect.Effect<void> =>
  Matching.valueTags(decided, { Commit: (commit) => commit.render, Cancel: () => Effect.void })

/** Decides each navigation the history hands over, and draws the screen it commits. */
export const make = Effect.fnUntraced(function*<Services>(deps: {
  readonly routes: ReadonlyArray<MountedRoute>
  /** Whether an address is the router's: of this origin, and of one of its routes. */
  readonly claims: (url: URL) => boolean
  readonly onScreenReads: ((screenId: ScreenId, reads: ReadonlyArray<LevelRead>) => void) | undefined
  /** Runs what the history or the renderer starts from their own callbacks. */
  readonly fork: <A, E>(effect: Effect.Effect<A, E>) => unknown
  /** Where a guard led the document's first screen instead, if one did. */
  readonly firstRedirect: MutableRef.MutableRef<Option.Option<string>>
  /** The last navigation to take the screen. */
  readonly shown: Ref.Ref<number>
  readonly screenFibers: FiberSet.FiberSet<unknown, unknown>
  readonly generation: () => Generation
  readonly screens: Screens.Screens
  readonly operations: Operations.Operations
  readonly branches: Branches.Branches<Services>
  readonly loads: Loads.Loads<Services>
  readonly resources: Resources.Resources
  readonly entryRetention: EntryRetention.EntryRetention
  readonly shipped: Shipped.Shipped
  readonly availability: Availability.Availability
  readonly runs: Runs.Runs
  readonly following: Following.Following
}) {
  const backend = yield* Navigation
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  const { routes, screens, operations, shown, screenFibers, generation } = deps
  const { now, notFound, invalid } = screens
  const { breakOperation } = operations
  const releasing = release(screens.publishWith)

  const underway = Underway.make()
  const { nextNavigation, counted } = underway
  const drawing = yield* Drawing.make({ screens, screenFibers, shown })
  const moves = yield* Moves.make({ fork: deps.fork, abortAttempt: operations.abortAttempt })
  const redirects = yield* Redirects.make({ claims: deps.claims, firstRedirect: deps.firstRedirect, operations, moves, underway })
  const commits = Commits.make({
    screens, operations, branches: deps.branches, following: deps.following, runs: deps.runs, draw: drawing.draw, shown,
    resyncLater: Effect.suspend(() => resyncLater),
  })
  const arrivals = yield* Arrivals.make({
    onScreenReads: deps.onScreenReads, screenFibers, shown, screens, drawing, operations, resources: deps.resources,
    fromRender: deps.availability.fromRender,
  })
  const decideFound = Destinations.make({
    store, generation, screens, operations, branches: deps.branches, entryRetention: deps.entryRetention,
    availability: deps.availability, following: deps.following, drawing, commits, redirects, arrivals,
    loadChain: BranchReads.make({
      store, screenFibers, read: deps.loads.read, resources: deps.resources, shippedFirst: deps.shipped.first,
      fromRender: deps.availability.fromRender,
    }),
  })

  /** The address in the URL bar without its fragment, as screens are told apart. */
  const urlPath = () => {
    const url = backend.currentUrl()
    return url.pathname + url.search
  }

  /** What the router decides for itself, with nobody's press behind it: the screen
   * of the address the URL bar has. */
  const ownRequest = (kind: NavigationRequest["kind"]): NavigationRequest => ({
    url: backend.currentUrl(),
    kind,
    deferred: false,
    formData: Option.none(),
    info: {},
    key: Option.none(),
    entryState: backend.currentState(),
  })

  /**
   * Once nothing is being decided, the screen is the one of the address in the URL
   * bar. A navigation that ends without drawing (interrupted, cancelled at its
   * origin, never committed) usually leaves both where they were; but Back, Forward
   * and a reload move the URL before they decide, and one of them stopped (Esc, a
   * link that then fails at its origin) left the URL without its screen. The router
   * then draws the URL's screen itself, as Back would have, numbered as the newest:
   * a navigation started after it still comes after it.
   */
  const resync: Effect.Effect<void> = Effect.suspend(() =>
    Bool.match(!underway.idle() || pathOf(now().screen.href) === urlPath(), {
      onTrue: () => Effect.void,
      onFalse: () => Effect.flatMap(counted(decideAs(ownRequest("traverse"), nextNavigation())), rendering),
    })
  ).pipe(Effect.withSpan("Router.resync"))
  const resyncLater: Effect.Effect<void> = Effect.suspend(() => Effect.forkIn(Effect.andThen(Effect.yieldNow, resync), scope)).pipe(Effect.asVoid)

  const decide = (request: NavigationRequest): Effect.Effect<Decision> =>
    Effect.suspend(() => {
      const id = nextNavigation()
      return counted(decideAs(request, id)).pipe(
        Effect.onError((cause) =>
          Bool.match(Cause.hasInterruptsOnly(cause), {
            onTrue: () => Effect.andThen(releasing(id), resyncLater),
            onFalse: () => Effect.andThen(breakOperation(request.info, cause), releasing(id)),
          })
        ),
        Effect.tap((decided) => Matching.valueTags(decided, { Cancel: () => resyncLater, Commit: () => Effect.void })),
      )
    })

  /** Decides a navigation in the generation that is current as it starts: its attempt
   * is a scope of that generation's, closed once what it decided is drawn or dropped. */
  const decideAs = (request: NavigationRequest, id: NavigationId): Effect.Effect<Decision> =>
    Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
      const owner = generation()
      const attempt = yield* Scope.fork(owner.scope, "sequential")
      const decision = yield* restore(owned(owner.scope,
        Effect.andThen(Deferred.await(owner.ready), decideAttempt(request, id, attempt)),
      )).pipe(Effect.onError((cause) => Scope.close(attempt, Exit.failCause(cause))))
      return yield* Matching.valueTags(decision, {
        Cancel: (cancelled): Effect.Effect<Decision> => Effect.as(Scope.close(attempt, Exit.interrupt()), cancelled),
        Commit: (commit): Effect.Effect<Decision> =>
          Effect.succeed({
            ...commit,
            render: owned(owner.scope, commit.render).pipe(Effect.onExit((exit) => Scope.close(attempt, exit))),
            abandon: commit.abandon.pipe(Effect.ensuring(Scope.close(attempt, Exit.interrupt()))),
          }),
      })
    }))

  /** An address no route matches draws Not Found; one whose params do not decode, its
   * route's error view; any other is a destination to decide. */
  const decideAttempt = Effect.fn("Router.decideAttempt")(function*(request: NavigationRequest, id: NavigationId, attempt: Scope.Scope): Effect.fn.Return<Decision> {
    const { url } = request
    return yield* Option.match(yield* matchChain(routes, url), {
      onNone: () => Effect.sync((): Decision => commits(request, id, Option.none(), [])({ screen: notFound(url) }, Effect.void, false)),
      onSome: (chain) =>
        Matching.valueTags(chain.page, {
          // Drawn by the route's error view: its code is got ready first, as any screen's.
          Invalid: (page): Effect.Effect<Decision> =>
            Effect.andThen(
              Effect.ignore(drawing.prepare({ routeIds: [page.route.id], state: "error" })),
              Effect.sync(() => commits(request, id, Option.some(page), [])({ screen: invalid(url, page) }, Effect.void, false)),
            ),
          Decoded: (page) => decideFound(request, id, attempt, chain.layouts, page),
        }),
    })
  })

  /** Decides the address on display again, as a reload would, and draws what it decides,
   * in `owner` (a new session's generation): nobody waits for it. */
  const redecide = (owner: Scope.Scope) =>
    Effect.suspend(() => Effect.forkIn(Effect.flatMap(counted(decideAs(ownRequest("reload"), nextNavigation())), rendering), owner)).pipe(Effect.asVoid)

  return { nextNavigation, ownRequest, decide, decideAs, redecide, navigateBackend: moves.navigateBackend, navigateFragment: moves.navigateFragment }
})

export type Navigations<Services> = Effect.Success<ReturnType<typeof make<Services>>>
