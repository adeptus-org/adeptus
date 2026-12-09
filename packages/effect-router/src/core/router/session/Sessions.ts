import { Deferred, Effect, Exit, FiberSet, MutableRef, Queue, Scope, Stream } from "effect"
import { SessionIdentity } from "../../Session"
import { fromPorts } from "../../store/Store"
import { detached } from "../../effect/services"
import { reportBackground, reportDrawFailure } from "../Background"
import type * as Generations from "./Generations"
import type * as Navigations from "../navigation/Navigations"
import type * as Runs from "../actions/Runs"
import type * as Screens from "../screen/Screens"
import type * as Shipped from "../firstscreen/Shipped"
import { Screen } from "../screen/State"
import type { ScreenData } from "../screen/State"

/** Follows the app's session: another one ends the work of the one before at once and
 * decides the screen again for the new one. */
export const make = Effect.fnUntraced(function*<Services>(deps: {
  /** The session the store holds data of now. */
  readonly identity: MutableRef.MutableRef<string>
  readonly generations: Generations.Generations
  readonly screenFibers: FiberSet.FiberSet<unknown, unknown>
  readonly screens: Screens.Screens
  readonly shipped: Shipped.Shipped
  readonly runs: Runs.Runs
  readonly navigations: Pick<Navigations.Navigations<Services>, "redecide">
  /** Forgets the optimistic changes shown for the session before. */
  readonly resetOptimism: Effect.Effect<void>
}) {
  const store = yield* fromPorts
  const session = yield* SessionIdentity
  const scope = yield* Scope.Scope
  const { identity, screenFibers } = deps
  const { generations, generation, newGeneration } = deps.generations
  const { nextScreen, now, publish } = deps.screens
  const { redecide } = deps.navigations
  // Another session (Bob where Alice was, without a navigation): nothing of Alice's is
  // shown a moment longer. The store moves to Bob's (her loads under way interrupted,
  // so a late answer is never written), the screen of the address goes to its loading
  // state at once, and is decided again for Bob, as a reload would.
  /** A screen with nothing of the session before: one that had data waits for it again. */
  const cleared = Screen.match({
    Ready: (screen): ScreenData => ({ _tag: "Loading", screenId: nextScreen(), href: screen.href, routeId: screen.routeId, params: screen.params, search: screen.search }),
    Failed: (screen): ScreenData => ({ _tag: "Loading", screenId: nextScreen(), href: screen.href, routeId: screen.routeId, params: screen.params, search: screen.search }),
    Loading: (screen): ScreenData => screen,
    Invalid: (screen): ScreenData => screen,
    NotFound: (screen): ScreenData => screen,
  })
  const onIdentity = Effect.fn("Router.onIdentity")(function*(next: string) {
    yield* Effect.when(
      Effect.gen(function*() {
        MutableRef.set(identity, next)
        // What a server's render answered was for the session before.
        deps.shipped.first.end()
        // What guards let open was for the session before: they run again. What a
        // server's render was still sending was for it too: released, never adopted.
        const previous = generation()
        const nextGeneration = yield* newGeneration
        MutableRef.set(generations, nextGeneration)
        deps.runs.clear()
        // Its actions' changes were the session before's: none is shown, nor taken back, here.
        yield* deps.resetOptimism
        yield* publish({ screen: cleared(now().screen), actions: {}, runs: [], pending: null, origin: null, linkFailure: null })
          .pipe(Effect.catchCause(reportDrawFailure))
        // The new session is ready only once its store is its own; what waits for it is
        // told how that ended, a failure too. A cleanup of the session before that fails
        // is logged: it does not keep the new one from starting.
        yield* Effect.gen(function*() {
          yield* Scope.close(previous.scope, Exit.interrupt())
            .pipe(Effect.catchCause(reportBackground("The session before could not be cleaned up")))
          yield* deps.shipped.endReservations
          yield* FiberSet.clear(screenFibers)
          yield* store.rotate(next)
        }).pipe(Effect.onExit((exit) => Deferred.done(nextGeneration.ready, exit)))
        yield* redecide(nextGeneration.scope)
      }),
      Effect.sync(() => next !== MutableRef.get(identity)),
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
    detached(Stream.runForEach(session.changes, (next) => Queue.offer(heard, next)).pipe(
      // The end of the app's own stream, were it to break: logged, as nobody waits for it.
      Effect.catchCause(reportBackground("The session's identity is no longer followed")),
    )),
    scope,
    { startImmediately: true },
  )
  // One change that fails is logged, and the next one is still followed.
  const reconcile = (next: string) =>
    onIdentity(next).pipe(Effect.catchCause(reportBackground("The router could not move to the session's new identity")))
  // The router is handed over once the identity read as it starts is followed.
  const caughtUp = yield* Deferred.make<void>()
  yield* Effect.forkIn(
    detached(Effect.andThen(
      Effect.flatMap(session.current, reconcile).pipe(Effect.ensuring(Deferred.succeed(caughtUp, undefined))),
      Effect.forever(Effect.flatMap(Queue.take(heard), reconcile)),
    ).pipe(Effect.catchCause(reportBackground("The session's identity is no longer followed")))),
    scope,
  )
  yield* Deferred.await(caughtUp)
})
