import { Context, Deferred, Effect, Exit, Fiber, Option, References, Scope } from "effect"
import { expect, it } from "vitest"
import { Route, nodeOf } from "../../src/core/route/Route"
import { ProviderKey, Providers, layer } from "../../src/core/router/session/Providers"

const one = Route.define({ id: "one" })
const two = Route.define({ id: "two" })
const tree = Route.tree([
  { path: "/one", route: one },
  { path: "/two", route: two },
])

it("releases concurrent providers independently even when both scopes start empty", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { acquire } = yield* Providers
      const parent = yield* Effect.scope
      const a = yield* Scope.fork(parent, "sequential")
      const b = yield* Scope.fork(parent, "sequential")
      const closed: Array<string> = []
      const key = (page: typeof one | typeof two) => {
        const route = Option.getOrThrow(nodeOf(tree, page))
        return new ProviderKey(parent, { route, params: {}, search: {} }, (scope) =>
          Effect.gen(function* () {
            yield* Scope.addFinalizer(
              scope,
              Effect.sync(() => {
                closed.push(route.id)
              }),
            )
            return Context.empty()
          }),
        )
      }
      // Yield during acquisition, before either provider installs its first finalizer.
      yield* Effect.all([acquire(key(one)).pipe(Scope.provide(a)), acquire(key(two)).pipe(Scope.provide(b))], {
        concurrency: "unbounded",
      })
      yield* Scope.close(a, Exit.void)
      expect(closed).toEqual(["one"])
      yield* Scope.close(b, Exit.void)
      expect(closed).toEqual(["one", "two"])
    }).pipe(Effect.scoped, Effect.provide(layer), Effect.provideService(References.MaxOpsBeforeYield, 8)),
  ))

it("a late borrower cannot hold a pending replacement after its owner leaves", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { acquire, borrow } = yield* Providers
      const parent = yield* Effect.scope
      const match = { route: Option.getOrThrow(nodeOf(tree, one)), params: {}, search: {} }
      const old = yield* Effect.scoped(acquire(new ProviderKey(parent, match, () => Effect.succeed(Context.empty()))))
      const started = yield* Deferred.make<void>()
      const released = yield* Deferred.make<void>()
      const replacement = new ProviderKey(parent, match, (scope) =>
        Effect.gen(function* () {
          yield* Scope.addFinalizer(scope, Effect.asVoid(Deferred.succeed(released, undefined)))
          yield* Deferred.succeed(started, undefined)
          return yield* Effect.never
        }),
      )
      const owner = yield* Effect.forkChild(Effect.scoped(acquire(replacement)))
      yield* Deferred.await(started)
      const late = yield* Effect.forkChild(Effect.scoped(borrow([old])), { startImmediately: true })
      yield* Fiber.interrupt(owner)
      expect(yield* Deferred.isDone(released)).toBe(true)
      expect(Exit.hasInterrupts(yield* Fiber.await(late))).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(layer)),
  ))
