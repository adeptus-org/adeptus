// What a router is made of is wired without a Layer: each piece made once, after the
// ones it reads, in the scope of the fiber that makes them, and released with it in
// the reverse order.
import { Context, Effect, Exit, Option, pipe, Scope } from "effect"
import { expect, it } from "vitest"
import * as Wiring from "../../src/core/effect/Wiring"

class First extends Context.Service<First, { readonly n: number }>()("test/First") {}
class Second extends Context.Service<Second, { readonly n: number }>()("test/Second") {}
class Given extends Context.Service<Given, { readonly n: number }>()("test/Given") {}

it("makes each piece once, after what it reads, and releases them in reverse", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const log: Array<string> = []
      const made = (name: string, n: number) =>
        Effect.as(
          Effect.acquireRelease(
            Effect.sync(() => log.push("make " + name)),
            () => Effect.sync(() => log.push("release " + name)),
          ),
          { n },
        )
      const first = Wiring.piece(
        First,
        Effect.flatMap(Given, (given) => made("first", given.n + 1)),
      )
      const second = Wiring.piece(
        Second,
        Effect.flatMap(First, (one) => made("second", one.n + 1)),
      )
      const scope = yield* Scope.make()
      const context = yield* pipe(
        Wiring.from(Context.make(Given, { n: 1 })),
        Wiring.add(first),
        Wiring.add(second),
        Wiring.build,
      ).pipe(Effect.provideService(Scope.Scope, scope))
      expect(Context.get(context, Given).n).toBe(1)
      expect(Context.get(context, First).n).toBe(2)
      expect(Context.get(context, Second).n).toBe(3)
      // Nothing the pieces gave stays provided to whoever built them.
      expect(Option.isNone(yield* Effect.serviceOption(First))).toBe(true)
      yield* Scope.close(scope, Exit.void)
      expect(log).toEqual(["make first", "make second", "release second", "release first"])
    }),
  ))
