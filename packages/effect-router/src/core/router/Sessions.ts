import { Deferred, Effect, Exit, FiberSet, MutableRef, Scope, Stream } from "effect"
import { SessionIdentity } from "../Session"
import { Store } from "../Store"
import { detached } from "../services"
import { reportBackground, reportDrawFailure } from "./Background"
import type * as Generations from "./Generations"
import type * as Navigations from "./Navigations"
import { rendering } from "./Navigations"
import type * as Runs from "./Runs"
import type * as Screens from "./Screens"
import type * as Shipped from "./Shipped"
import { Screen } from "./State"
import type { ScreenData } from "./State"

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
  readonly navigations: Pick<Navigations.Navigations<Services>, "nextNavigation" | "ownRequest" | "counted" | "decideAs">
}) {
  const store = yield* Store
  const session = yield* SessionIdentity
  const scope = yield* Scope.Scope
  const { identity, screenFibers } = deps
  const { generations, generation, newGeneration } = deps.generations
  const { nextScreen, now, publish } = deps.screens
  const { reserved, releaseReserved, onceForFirst } = deps.shipped
  const { byIntent, bySource } = deps.runs
  const { nextNavigation, ownRequest, counted, decideAs } = deps.navigations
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
        onceForFirst.clear()
        // What guards let open was for the session before: they run again. What a
        // server's render was still sending was for it too: released, never adopted.
        const previous = generation()
        const nextGeneration = yield* newGeneration
        MutableRef.set(generations, nextGeneration)
        byIntent.clear()
        bySource.clear()
        yield* publish({ screen: cleared(now().screen), actions: {}, runs: [], pending: null, origin: null, linkFailure: null })
          .pipe(Effect.catchCause(reportDrawFailure))
        // The new session is ready only once its store is its own; what waits for it is
        // told how that ended, a failure too. A cleanup of the session before that fails
        // is logged: it does not keep the new one from starting.
        yield* Effect.gen(function*() {
          yield* Scope.close(previous.scope, Exit.interrupt())
            .pipe(Effect.catchCause(reportBackground("The session before could not be cleaned up")))
          yield* releaseReserved
          yield* FiberSet.clear(screenFibers)
          reserved.clear()
          yield* store.rotate(next)
        }).pipe(Effect.onExit((exit) => Deferred.done(nextGeneration.ready, exit)))
        const request = ownRequest("reload")
        const id = nextNavigation()
        yield* Effect.forkIn(Effect.flatMap(counted(decideAs(request, id)), rendering), nextGeneration.scope)
      }),
      Effect.sync(() => next !== MutableRef.get(identity)),
    )
  })
  // Listened to first, then the identity read again: a change made between the router's
  // first read and this point, told to nobody, is still followed. The subscription is
  // taken here, in the router's scope, before the read: none can fall between them.
  const heard = yield* Stream.toPull(session.changes)
  // One change that fails is logged, and the next one is still followed. So is the
  // end of the app's own stream, were it to break: nobody waits for this fiber.
  yield* Effect.forkIn(
    detached(Stream.runForEach(Stream.fromPull(Effect.succeed(heard)), (next) =>
      onIdentity(next).pipe(Effect.catchCause(reportBackground("The router could not move to the session's new identity")))).pipe(
        Effect.catchCause(reportBackground("The session's identity is no longer followed")),
      )),
    scope,
  )
  yield* onIdentity(yield* session.current).pipe(
    Effect.catchCause(reportBackground("The router could not move to the session's new identity")),
  )
})
