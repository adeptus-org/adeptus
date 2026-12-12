import { Boolean as Bool, Cause, Context, Deferred, Effect, Exit, Layer, Match as Matching, Option, Scope } from "effect"
import type { NavigationId } from "../../Ids"
import { Navigation } from "../../Navigation"
import type { Decision, NavigationRequest } from "../../Navigation"
import { matchChain, type Chain } from "../../route/Route"
import { pathOf } from "../reads/Addresses"
import { EngineConfig } from "../Config"
import * as Arrivals from "./Arrivals"
import * as BranchReads from "../reads/BranchReads"
import * as Commits from "./Commits"
import { CommitSteps } from "./Commits"
import * as Destinations from "./Destinations"
import { DestinationDecisions } from "./Destinations"
import * as Drawing from "../screen/Drawing"
import { ScreenDrawing } from "../screen/Drawing"
import { Lifetimes, owned } from "../session/Generations"
import { release } from "./Holds"
import * as Moves from "./Moves"
import * as Expiries from "./Expiries"
import { HistoryMoves } from "./Moves"
import { NavigationOperations } from "./Operations"
import * as Redirects from "./Redirects"
import { ScreenState } from "../screen/Screens"
import * as Underway from "./Underway"
import { NavigationsUnderway } from "./Underway"
import { ScreenNames } from "../screen/ScreenNames"
import { address } from "../reads/Addresses"
import { JournalWriter, outcomeOf } from "../../journal/Writer"
import type { NavigationBy, NavigationOutcome } from "../../journal/Event"

// The one authority over navigations: which attempt is still current, when one is
// cancelled, and when its screen is published. Every other module is a capability it
// uses: drawing (`Drawing`), committing (`Commits`), a destination's guards
// (`Destinations`) and its arrival (`Arrivals`), redirects (`Redirects`) and the
// history's moves (`Moves`).

/** What a decision the router made for itself goes on to: its drawing, if it commits;
 * the navigation it leads to, if it redirects. Nothing holds it: there is no history's
 * navigation to carry the redirect out in. */
export const rendering = (decided: Decision): Effect.Effect<void> =>
  Matching.valueTags(decided, { Commit: (commit) => commit.render, Cancel: () => Effect.void, Redirect: (redirect) => redirect.again })

/** Decides each navigation the history hands over, and draws the screen it commits. */
export const make = Effect.fnUntraced(function*() {
  const backend = yield* Navigation
  const scope = yield* Scope.Scope
  const { routes } = yield* EngineConfig
  const { now, publishWith } = yield* ScreenState
  const { notFound, invalid } = yield* ScreenNames
  const { generation } = yield* Lifetimes
  const { breakOperation } = yield* NavigationOperations
  const releasing = release(publishWith)
  const underway = yield* NavigationsUnderway
  const { nextNavigation, counted } = underway
  const drawing = yield* ScreenDrawing
  const moves = yield* HistoryMoves
  const commits = yield* CommitSteps
  const { firstRedirect } = yield* Redirects.Redirecting
  const decideFound = yield* DestinationDecisions
  const journal = yield* JournalWriter
  /** How a navigation ended, told to the journal. Its drawing tells whether it drew
   * its screen or another's (`Commits`): here, only what stopped it before. */
  const ended = (navigation: NavigationId, outcome: NavigationOutcome) => journal.write({ _tag: "NavigationEnded", navigation, outcome })
  /** A deciding or a drawing that did not succeed: how it stopped. */
  const stopped = (navigation: NavigationId) => <A, E>(exit: Exit.Exit<A, E>) =>
    Matching.value(outcomeOf(exit)).pipe(
      Matching.when("success", () => Effect.void),
      Matching.when("interrupted", () => ended(navigation, "interrupted")),
      Matching.when("failure", () => ended(navigation, "failed")),
      Matching.exhaustive,
    )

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
      onFalse: () => Effect.flatMap(counted(decideAs(ownRequest("traverse"), nextNavigation(), "router")), rendering),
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
        // Neither draws: the URL may be left without its screen (Back, then a redirect
        // that a newer navigation supersedes).
        Effect.tap((decided) => Matching.valueTags(decided, { Cancel: () => resyncLater, Redirect: () => resyncLater, Commit: () => Effect.void })),
      )
    })

  /** Decides a navigation in the generation that is current as it starts: its attempt
   * is a scope of that generation's, closed once what it decided is drawn or dropped. */
  /** Who asked for a navigation, as its request says: the first screen, a redirect, or the reader. */
  const askedBy = (request: NavigationRequest): NavigationBy =>
    request.initial === true ? "initial" : request.info.redirects !== undefined ? "redirect" : "user"

  const decideAs = (request: NavigationRequest, id: NavigationId, by: NavigationBy = askedBy(request), initial?: Option.Option<Chain>): Effect.Effect<Decision> => {
    // Each navigation is a span, deciding and then drawing: what a trace shows of it,
    // with what the router tells of it as its events.
    const attributes = { "router.navigation": id, "router.href": address(request.url), "router.kind": request.kind, "router.by": by }
    return decideIn(request, id, by, attributes, initial).pipe(Effect.withSpan("Router.decide", { attributes }), journal.operations.start)
  }

  const decideIn = (request: NavigationRequest, id: NavigationId, by: NavigationBy, attributes: Record<string, unknown>, initial?: Option.Option<Chain>): Effect.Effect<Decision> =>
    Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
      yield* journal.write({ _tag: "NavigationStarted", navigation: id, href: address(request.url), kind: request.kind, by })
      const owner = generation()
      const attempt = yield* Scope.fork(owner.scope, "sequential")
      const decision = yield* restore(owned(owner.scope,
        Effect.andThen(Deferred.await(owner.ready), decideAttempt(request, id, attempt, initial)),
      )).pipe(Effect.onError((cause) => Effect.andThen(stopped(id)(Exit.failCause(cause)), Scope.close(attempt, Exit.failCause(cause)))))
      // The history can run these callbacks later, on another fiber.
      const resume = journal.operations.resume(journal.operations.current())
      /** A decision that draws nothing of its own: its attempt ends here. */
      const undrawn = (decided: Decision): Effect.Effect<Decision> =>
        Effect.as(Effect.andThen(ended(id, "cancelled"), Scope.close(attempt, Exit.interrupt())), decided)
      return yield* Matching.valueTags(decision, {
        Cancel: undrawn,
        Redirect: undrawn,
        Commit: (commit): Effect.Effect<Decision> =>
          Effect.succeed({
            ...commit,
            render: owned(owner.scope, commit.render).pipe(
              Effect.onExit((exit) => Effect.andThen(stopped(id)(exit), Scope.close(attempt, exit))),
              Effect.withSpan("Router.render", { attributes }), resume,
            ),
            // The browser never committed it: the URL may be left without its screen.
            abandon: commit.abandon.pipe(
              Effect.ensuring(ended(id, "abandoned")),
              Effect.ensuring(resyncLater),
              Effect.ensuring(Scope.close(attempt, Exit.interrupt())),
              Effect.withSpan("Router.abandon", { attributes }), resume,
            ),
          }),
      })
    }))

  /** An address no route matches draws Not Found; one whose params do not decode, its
   * route's error view; any other is a destination to decide. */
  const decideAttempt = Effect.fn("Router.decideAttempt")(function*(request: NavigationRequest, id: NavigationId, attempt: Scope.Scope, initial?: Option.Option<Chain>): Effect.fn.Return<Decision> {
    const { url } = request
    return yield* Option.match(initial ?? (yield* matchChain(routes, url)), {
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
    Effect.suspend(() => Effect.forkIn(Effect.flatMap(counted(decideAs(ownRequest("reload"), nextNavigation(), "router")), rendering), owner)).pipe(Effect.asVoid)

  return { nextNavigation, ownRequest, decide, decideAs, redecide, firstRedirect, navigateBackend: moves.navigateBackend, navigateFragment: moves.navigateFragment }
})

export type Navigations = Effect.Success<ReturnType<typeof make>>

/** The one authority over navigations, as the router and its sessions use it. */
export class RouterNavigations extends Context.Service<RouterNavigations, Navigations>()("effect-router/router/RouterNavigations") {}

/** The navigations, with every capability they use: built for this router only, each
 * capability once (a layer is built once however many pieces need it), none seen outside. */
export const layer = Layer.effect(RouterNavigations, make()).pipe(
  Layer.provide(Destinations.layer),
  Layer.provide(Layer.mergeAll(Commits.layer, Redirects.layer, Arrivals.layer, BranchReads.layer)),
  Layer.provide(Layer.mergeAll(Drawing.layer, Moves.layer, Expiries.layer)),
  Layer.provide(Underway.layer),
)
