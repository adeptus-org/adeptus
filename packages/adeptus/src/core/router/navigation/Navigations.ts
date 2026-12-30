import { Boolean as Bool, Cause, Context, Deferred, Effect, Exit, Match as Matching, Option, pipe, Scope } from "effect"
import * as Wiring from "../../effect/Wiring"
import type { NavigationId } from "../../Ids"
import { isLed, Navigation, RouterInfo } from "../../Navigation"
import type { Decision, NavigationRequest } from "../../Navigation"
import { matchChain } from "../../route/Route"
import { MatchIds } from "../screen/Matches"
import type { FoundChain } from "../screen/State"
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
import * as Preloads from "./Preloads"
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
  Matching.valueTags(decided, {
    Commit: (commit) => Effect.asVoid(commit.render),
    Cancel: () => Effect.void,
    Redirect: (redirect) => redirect.again,
  })

/** Decides each navigation the history hands over, and draws the screen it commits. */
/** The one authority over navigations, as the router and its sessions use it. */
export interface Navigations {
  /** Numbers a navigation as it starts: the later the greater. */
  readonly nextNavigation: () => NavigationId
  /** The number of the newest navigation. */
  readonly latest: () => number
  /** A POST replaces its entry: the screen it leads to, waited for when it is the router's. */
  readonly afterAction: (to: URL, revalidateInputs: boolean) => Effect.Effect<void>
  /** What the router decides for itself, with nobody's press behind it: the screen of
   * the address the URL bar has. */
  readonly ownRequest: (kind: NavigationRequest["kind"]) => Effect.Effect<NavigationRequest>
  /** Decides a navigation the history holds. */
  readonly decide: (request: NavigationRequest) => Effect.Effect<Decision>
  /** Decides a navigation already numbered, from the chain its address resolves to. */
  readonly decideAs: (
    request: NavigationRequest,
    id: NavigationId,
    by: NavigationBy,
    resolve: Effect.Effect<Option.Option<FoundChain>>,
  ) => Effect.Effect<Decision>
  /** Decides the address on display again, as a reload would, and draws it, in `owner`. */
  readonly redecide: (owner: Scope.Scope) => Effect.Effect<void>
  /** Where a guard or loader led the document's first screen instead, if one did. */
  readonly firstRedirect: () => Option.Option<Redirects.FirstRedirect>
  readonly navigateBackend: HistoryMoves["Service"]["navigateBackend"]
  readonly navigateFragment: HistoryMoves["Service"]["navigateFragment"]
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const backend = yield* Navigation
  const scope = yield* Scope.Scope
  const { routes, claims } = yield* EngineConfig
  const { now, publishWith } = yield* ScreenState
  const { notFound, invalid } = yield* ScreenNames
  const { generation } = yield* Lifetimes
  const { identify } = yield* MatchIds
  const { breakOperation, awaitOperation, abandonedBy } = yield* NavigationOperations
  const releasing = release(publishWith)
  const underway = yield* NavigationsUnderway
  const { nextNavigation, counted } = underway
  const drawing = yield* ScreenDrawing
  const moves = yield* HistoryMoves
  const { commits } = yield* CommitSteps
  const { firstRedirect } = yield* Redirects.Redirecting
  const decideFound = yield* DestinationDecisions
  const journal = yield* JournalWriter
  /** How a navigation ended, told to the journal. Its drawing tells whether it drew
   * its screen or another's (`Commits`): here, only what stopped it before. */
  const ended = (navigation: NavigationId, outcome: NavigationOutcome) =>
    journal.write({ _tag: "NavigationEnded", navigation, outcome })
  /** A deciding or a drawing that did not succeed: how it stopped. */
  const stopped =
    (navigation: NavigationId) =>
    <A, E>(exit: Exit.Exit<A, E>) =>
      Matching.value(outcomeOf(exit)).pipe(
        Matching.when("success", () => Effect.void),
        Matching.when("interrupted", () => ended(navigation, "interrupted")),
        Matching.when("failure", () => ended(navigation, "failed")),
        Matching.exhaustive,
      )

  /** The address in the URL bar without its fragment, as screens are told apart. */
  const urlPath = Effect.map(backend.currentUrl, (url) => url.pathname + url.search)

  /** What the router decides for itself, with nobody's press behind it: the screen
   * of the address the URL bar has. */
  const ownRequest = (kind: NavigationRequest["kind"]): Effect.Effect<NavigationRequest> =>
    Effect.map(
      Effect.all({ url: backend.currentUrl, entryState: backend.currentState }),
      ({ url, entryState }): NavigationRequest => ({
        url,
        kind,
        deferred: false,
        formData: Option.none(),
        info: RouterInfo.make({}),
        key: Option.none(),
        source: null,
        entryState,
        initial: false,
      }),
    )
  /** The router's own decision of the address the URL bar has, numbered as the newest. */
  const decideOwn = (kind: NavigationRequest["kind"]) =>
    Effect.flatMap(ownRequest(kind), (request) =>
      Effect.flatMap(counted(decideNew(request, nextNavigation(), "router")), rendering),
    )

  /**
   * Once nothing is being decided, the screen is the one of the address in the URL
   * bar. A navigation that ends without drawing (interrupted, cancelled at its
   * origin, never committed) usually leaves both where they were; but Back, Forward
   * and a reload move the URL before they decide, and one of them stopped (Esc, a
   * link that then fails at its origin) left the URL without its screen. The router
   * then draws the URL's screen itself, as Back would have, numbered as the newest:
   * a navigation started after it still comes after it.
   */
  const resync: Effect.Effect<void> = Effect.flatMap(urlPath, (here) =>
    Bool.match(!underway.idle() || pathOf(now().screen.href) === here, {
      onTrue: () => Effect.void,
      onFalse: () => decideOwn("traverse"),
    }),
  ).pipe(Effect.withSpan("Router.resync"))
  const resyncLater: Effect.Effect<void> = Effect.suspend(() =>
    Effect.forkIn(Effect.andThen(Effect.yieldNow, resync), scope),
  ).pipe(Effect.asVoid)

  const decide = (request: NavigationRequest): Effect.Effect<Decision> =>
    Effect.suspend(() => {
      const id = nextNavigation()
      // Given up by whoever waits for it (`router.navigate`, interrupted) while it is
      // still being decided: stopped there, as Stop would, and nothing moves.
      const deciding = Effect.raceFirst(
        counted(decideNew(request, id, askedBy(request))),
        Effect.andThen(abandonedBy(request.info), Effect.interrupt),
      )
      return deciding.pipe(
        Effect.onError((cause) =>
          Bool.match(Cause.hasInterruptsOnly(cause), {
            onTrue: () => Effect.andThen(releasing(id), resyncLater),
            onFalse: () => Effect.andThen(breakOperation(request.info, cause), releasing(id)),
          }),
        ),
        // Neither draws: the URL may be left without its screen (Back, then a redirect
        // that a newer navigation supersedes).
        Effect.tap((decided) =>
          Matching.valueTags(decided, {
            Cancel: () => resyncLater,
            Redirect: () => resyncLater,
            Commit: () => Effect.void,
          }),
        ),
      )
    })

  /** Who asked for a navigation, as its request says: the first screen, one a guard,
   * a load or an action led to, or the reader. */
  const askedBy = (request: NavigationRequest): NavigationBy =>
    Matching.value({
      initial: request.initial,
      led: isLed(request.info),
    }).pipe(
      Matching.withReturnType<NavigationBy>(),
      Matching.when({ initial: true }, () => "initial"),
      Matching.when({ led: true }, () => "redirect"),
      Matching.orElse(() => "user"),
    )

  const decideNew = (request: NavigationRequest, id: NavigationId, by: NavigationBy) =>
    decideAs(request, id, by, Effect.map(matchChain(routes, request.url), Option.map(identify)))

  const decideAs = (
    request: NavigationRequest,
    id: NavigationId,
    by: NavigationBy,
    resolve: Effect.Effect<Option.Option<FoundChain>>,
  ): Effect.Effect<Decision> => {
    // Each navigation is a span, deciding and then drawing: what a trace shows of it,
    // with what the router tells of it as its events.
    const attributes = {
      "router.navigation": id,
      "router.href": address(request.url),
      "router.kind": request.kind,
      "router.by": by,
    }
    return decideIn(request, id, by, attributes, resolve).pipe(
      Effect.withSpan("Router.decide", { attributes }, { captureStackTrace: false }),
      journal.operations.start,
    )
  }

  /** Decides a navigation in the generation that is current as it starts: its attempt
   * is a scope of that generation's, closed once what it decided is drawn or dropped. */
  const decideIn = (
    request: NavigationRequest,
    id: NavigationId,
    by: NavigationBy,
    attributes: Record<string, unknown>,
    resolve: Effect.Effect<Option.Option<FoundChain>>,
  ): Effect.Effect<Decision> =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        yield* journal.write({
          _tag: "NavigationStarted",
          navigation: id,
          href: address(request.url),
          kind: request.kind,
          by,
        })
        const owner = generation()
        const attempt = yield* Scope.fork(owner.scope, "sequential")
        const decision = yield* restore(
          owned(owner.scope, Effect.andThen(Deferred.await(owner.ready), decideAttempt(request, id, attempt, resolve))),
        ).pipe(
          Effect.onError((cause) =>
            Effect.andThen(stopped(id)(Exit.failCause(cause)), Scope.close(attempt, Exit.failCause(cause))),
          ),
        )
        // The history can run these callbacks later, on another fiber.
        const resume = journal.operations.resume(yield* journal.operations.current)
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
                Effect.withSpan("Router.render", { attributes }, { captureStackTrace: false }),
                resume,
              ),
              // The browser never committed it: the URL may be left without its screen.
              abandon: commit.abandon.pipe(
                Effect.ensuring(ended(id, "abandoned")),
                Effect.ensuring(resyncLater),
                Effect.ensuring(Scope.close(attempt, Exit.interrupt())),
                Effect.withSpan("Router.abandon", { attributes }),
                resume,
              ),
            }),
        })
      }),
    )

  /** An address no route matches draws Not Found; one whose params do not decode, its
   * route's error view; any other is a destination to decide. */
  const decideAttempt = Effect.fn("Router.decideAttempt", { captureStackTrace: false })(function* (
    request: NavigationRequest,
    id: NavigationId,
    attempt: Scope.Scope,
    resolve: Effect.Effect<Option.Option<FoundChain>>,
  ): Effect.fn.Return<Decision> {
    const { url } = request
    return yield* Option.match(yield* resolve, {
      onNone: () =>
        Effect.succeed(commits(request, id, Option.none(), [])(Commits.terminal("not-found", () => notFound(url)))),
      onSome: (chain) =>
        Matching.valueTags(chain.page, {
          // Drawn by the route's error view: its code is got ready first, as any screen's.
          Invalid: (page): Effect.Effect<Decision> =>
            Effect.as(
              Effect.ignore(drawing.prepare({ routeIds: [page.route.id], state: "error" })),
              commits(request, id, Option.some(page), [])(Commits.terminal("invalid", () => invalid(url, page))),
            ),
          Decoded: (page) => decideFound(request, id, attempt, chain.layouts, page),
        }),
    })
  })

  /** Decides the address on display again, as a reload would, and draws what it decides,
   * in `owner` (a new session's generation): nobody waits for it. */
  const redecide = (owner: Scope.Scope) => Effect.asVoid(Effect.forkIn(decideOwn("reload"), owner))

  /** A POST replaces its entry. Wait for the new screen before expiring keys
   * that could trigger a read of the page the write just removed. */
  const afterAction = (to: URL, revalidateInputs: boolean) =>
    claims(to)
      ? Effect.ignore(
          awaitOperation(address(to), (token) =>
            Effect.asVoid(
              moves.navigateBackend(
                to,
                "replace",
                RouterInfo.make({ token: Option.some(token), afterAction: true, revalidateInputs }),
              ),
            ),
          ),
        )
      : Effect.asVoid(moves.navigateBackend(to, "replace", RouterInfo.make({})))

  return RouterNavigations.of({
    nextNavigation,
    latest: underway.latest,
    afterAction,
    ownRequest,
    decide,
    decideAs,
    redecide,
    firstRedirect,
    navigateBackend: moves.navigateBackend,
    navigateFragment: moves.navigateFragment,
  })
})

/** The one authority over navigations, as the router and its sessions use it. */
export class RouterNavigations
  extends /*#__PURE__*/ Context.Service<RouterNavigations, Navigations>()("adeptus/router/RouterNavigations") {}

const navigations = /*#__PURE__*/ Wiring.piece(RouterNavigations, /*#__PURE__*/ make())

/** The navigations, after every capability they use: built for this router only,
 * each capability once, after what it reads. */
export const wire = <A, E, R>(self: Wiring.Wiring<A, E, R>) =>
  pipe(
    self,
    Wiring.add(Underway.piece),
    Wiring.add(Expiries.piece),
    Wiring.add(Moves.piece),
    Wiring.add(Drawing.piece),
    Wiring.add(BranchReads.piece),
    Wiring.add(Commits.piece),
    Wiring.add(Arrivals.piece),
    Wiring.add(Redirects.piece),
    Wiring.add(Destinations.piece),
    Wiring.add(navigations),
    Wiring.add(Preloads.piece),
  )
