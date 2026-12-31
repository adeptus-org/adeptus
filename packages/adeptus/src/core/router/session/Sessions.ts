import { Deferred, Effect, Exit, Queue, Scope, Stream } from "effect"
import { SessionIdentity } from "../../Session"
import type { NavigationId } from "../../Ids"
import type { Timing } from "../../inspector/RouterTiming"
import { fromPorts } from "../../store/Store"
import { detached } from "../../effect/services"
import { reportBackground } from "../Background"
import { Screen } from "../screen/State"
import type { ScreenData } from "../screen/State"
import { Lifetimes } from "./Generations"
import { ScreenState } from "../screen/Screens"
import { RouterNavigations } from "../navigation/Navigations"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { PendingChanges } from "../actions/PendingChanges"
import { ScreenNames } from "../screen/ScreenNames"

/** Follows the app's session: another one ends the work of the one before at once and
 * decides the screen again for the new one. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* (timing: Timing, firstId: NavigationId) {
  const store = yield* fromPorts
  const session = yield* SessionIdentity
  const scope = yield* Scope.Scope
  const { identity, follow } = yield* Lifetimes
  const { now, publish, endScreenWork } = yield* ScreenState
  const { nextScreen } = yield* ScreenNames
  const { redecide } = yield* RouterNavigations
  const shipped = yield* ShippedAnswers
  const { reset: resetOptimism } = yield* PendingChanges
  // Another session (Bob where Alice was, without a navigation): nothing of Alice's is
  // shown a moment longer. The store moves to Bob's (her loads under way interrupted,
  // so a late answer is never written), the screen of the address goes to its loading
  // state at once, and is decided again for Bob, as a reload would.
  /** A screen with nothing of the session before: one that had data waits for it again. */
  const cleared = Screen.match({
    Ready: (screen): ScreenData => ({
      _tag: "Loading",
      screenId: nextScreen(),
      href: screen.href,
      routeId: screen.routeId,
      params: screen.params,
      search: screen.search,
      layouts: [],
    }),
    Failed: (screen): ScreenData => ({
      _tag: "Loading",
      screenId: nextScreen(),
      href: screen.href,
      routeId: screen.routeId,
      params: screen.params,
      search: screen.search,
      layouts: [],
    }),
    // The layouts it kept were read for the session before.
    Loading: (screen): ScreenData => ({ ...screen, layouts: [] }),
    Invalid: (screen): ScreenData => screen,
    NotFound: (screen): ScreenData => screen,
  })
  const onIdentity = Effect.fn("Router.onIdentity", { captureStackTrace: false })(function* (next: string) {
    yield* Effect.when(
      Effect.gen(function* () {
        const { previous, next: nextGeneration } = yield* follow(next)
        // What a server's render answered was for the session before.
        shipped.first.end()
        // What guards let open was for the session before: they run again (a new
        // generation). What a server's render was still sending was for it too:
        // released, never adopted. Its runs are never told again (`ActionRuns` is of
        // one generation).
        // Its actions' changes were the session before's: none is shown, nor taken back, here.
        yield* resetOptimism
        yield* publish({
          screen: cleared(now().screen),
          actions: {},
          runs: [],
          pending: null,
          origin: null,
          linkFailure: null,
        }).pipe(Effect.catchCause(reportBackground("The screen of the session before could not be cleared")))
        // The new session is ready only once its store is its own; what waits for it is
        // told how that ended, a failure too. A cleanup of the session before that fails
        // is logged: it does not keep the new one from starting.
        yield* Effect.gen(function* () {
          yield* Scope.close(previous.scope, Exit.interrupt()).pipe(
            Effect.catchCause(reportBackground("The session before could not be cleaned up")),
          )
          yield* shipped.endReservations
          yield* endScreenWork
          yield* store.rotate(next)
        }).pipe(Effect.onExit((exit) => Deferred.done(nextGeneration.ready, exit)))
        yield* redecide(nextGeneration.scope)
      }),
      Effect.sync(() => next !== identity()),
    )
  })
  // One consumer reconciles the router with the session, one change at a time: the
  // identity read again as it starts listening, then every change heard after it, in
  // that order. Two transitions never run at once, and a read that ends late is never
  // followed by a change it is older than. Listened to first, then read: a change made
  // between the router's first read and this point, told to nobody, is still followed.
  // The app's stream is listened to here, at once, in the router's scope, before the
  // read; what it tells waits in order for the consumer.
  const heard = yield* Queue.unbounded<string>()
  yield* Effect.forkIn(
    detached(
      Stream.runForEach(session.changes, (next) => Queue.offer(heard, next)).pipe(
        // The end of the app's own stream, were it to break: logged, as nobody waits for it.
        Effect.catchCause(reportBackground("The session's identity is no longer followed")),
      ),
    ),
    scope,
    { startImmediately: true },
  )
  // One change that fails is logged, and the next one is still followed.
  const reconcile = (next: string) =>
    onIdentity(next).pipe(
      Effect.catchCause(reportBackground("The router could not move to the session's new identity")),
    )
  // The router is handed over once the identity read as it starts is followed.
  const caughtUp = yield* Deferred.make<void>()
  yield* Effect.forkIn(
    detached(
      Effect.andThen(
        timing
          .scheduled(Effect.flatMap(session.current, reconcile), "session-queue", "session-sync", firstId)
          .pipe(Effect.ensuring(Deferred.succeed(caughtUp, undefined))),
        Effect.forever(Effect.flatMap(Queue.take(heard), reconcile)),
      ).pipe(Effect.catchCause(reportBackground("The session's identity is no longer followed"))),
    ),
    scope,
  )
  yield* Deferred.await(caughtUp)
})
