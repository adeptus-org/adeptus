import { Context, Deferred, Effect, Fiber, MutableRef, Option, Ref, Scope } from "effect"
import * as Wiring from "../../effect/Wiring"

/** The work done for one session: what a change of session ends at once. */
export interface Generation {
  readonly scope: Scope.Closeable
  /** What holds the services of the branch on display, until another takes its place. */
  readonly display: Ref.Ref<Option.Option<Scope.Closeable>>
  readonly ready: Deferred.Deferred<void>
}

/** Either owner can stop the work: closing the generation, or interrupting its caller. */
export const owned = <A, E>(owner: Scope.Scope, task: Effect.Effect<A, E>) =>
  Effect.acquireUseRelease(Effect.forkIn(task, owner, { startImmediately: true }), Fiber.join, Fiber.interrupt)

/** The router's generations: whose data it draws, the work of the session on display,
 * and a new generation for the next. Read synchronously from the history's callbacks
 * and from inside state changes, so the reads are plain functions. */
export interface Generations {
  /** Whose data the router draws now: the app's session, as the router last followed it. */
  readonly identity: () => string
  /** The work of the session on display. */
  readonly generation: () => Generation
  /** Follows another session: its identity at once, and a new generation in place of
   * the one before, which it gives back for its caller to end. */
  readonly follow: (identity: string) => Effect.Effect<{ readonly previous: Generation; readonly next: Generation }>
}

/** The router's generations, each a scope under the router's own: the current one
 * ready at once, and a new one made for each change of session. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* (
  initialIdentity: string,
): Effect.fn.Return<Generations, never, Scope.Scope> {
  const scope = yield* Scope.Scope
  const identity = MutableRef.make(initialIdentity)
  const newGeneration: Effect.Effect<Generation> = Effect.gen(function* () {
    return {
      scope: yield* Scope.fork(scope, "parallel"),
      display: yield* Ref.make(Option.none<Scope.Closeable>()),
      ready: yield* Deferred.make<void>(),
    }
  })
  const generations = MutableRef.make(yield* newGeneration)
  const generation = () => MutableRef.get(generations)
  yield* Deferred.succeed(generation().ready, undefined)
  const follow = Effect.fnUntraced(function* (next: string) {
    MutableRef.set(identity, next)
    const fresh = yield* newGeneration
    return { previous: MutableRef.getAndSet(generations, fresh), next: fresh }
  })
  return { identity: () => MutableRef.get(identity), generation, follow }
})

/** The router's generations: the work of the session on display, and a new one for the next. */
export class Lifetimes extends /*#__PURE__*/ Context.Service<Lifetimes, Generations>()("adeptus/router/Lifetimes") {}

export const piece = (initialIdentity: string) => Wiring.piece(Lifetimes, make(initialIdentity))

/** The piece made alone, as a Layer. */
export const layer = (initialIdentity: string) => Wiring.layer(piece(initialIdentity))
