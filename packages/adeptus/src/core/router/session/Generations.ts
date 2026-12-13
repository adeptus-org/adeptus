import { Context, Deferred, Effect, Fiber, Layer, MutableRef, Option, Scope } from "effect"

/** The work done for one session: what a change of session ends at once. */
export interface Generation {
  readonly scope: Scope.Closeable
  /** What holds the services of the branch on display, until another takes its place. */
  readonly display: MutableRef.MutableRef<Option.Option<Scope.Closeable>>
  readonly ready: Deferred.Deferred<void>
}

/** Either owner can stop the work: closing the generation, or interrupting its caller. */
export const owned = <A, E>(owner: Scope.Scope, task: Effect.Effect<A, E>) =>
  Effect.acquireUseRelease(Effect.forkIn(task, owner, { startImmediately: true }), Fiber.join, Fiber.interrupt)

/** The router's generations, each a scope under the router's own: the current one
 * ready at once, and a new one made for each change of session. */
export const make = Effect.fnUntraced(function*(initialIdentity: string) {
  const scope = yield* Scope.Scope
  /** Whose data the router draws now: the app's session, as the router last followed it. */
  const identity = MutableRef.make(initialIdentity)
  const newGeneration: Effect.Effect<Generation> = Effect.gen(function*() {
    return {
      scope: yield* Scope.fork(scope, "parallel"),
      display: MutableRef.make(Option.none<Scope.Closeable>()),
      ready: yield* Deferred.make<void>(),
    }
  })
  const generations = MutableRef.make(yield* newGeneration)
  const generation = () => MutableRef.get(generations)
  yield* Deferred.succeed(generation().ready, undefined)
  return { identity, generations, generation, newGeneration }
})

export type Generations = Effect.Success<ReturnType<typeof make>>

/** The router's generations: the work of the session on display, and a new one for the next. */
export class Lifetimes extends Context.Service<Lifetimes, Generations>()("adeptus/router/Lifetimes") {}

export const layer = (initialIdentity: string) => Layer.effect(Lifetimes, make(initialIdentity))
