// What `router.navigate` waits for: told once, by the attempt that speaks for it now.
import { Effect, Fiber, Result } from "effect"
import { describe, expect, it } from "vitest"
import * as Operations from "../../src/core/router/navigation/Operations"

describe("an awaited navigation", () => {
  it("a redirect hands it to the next attempt: the attempt it replaced answers nobody", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const operations = yield* Operations.make()
          let started = ""
          const waiting = yield* Effect.forkChild(
            operations.awaitOperation("/a", (token) => {
              started = token
            }),
            { startImmediately: true },
          )
          yield* Effect.yieldNow
          yield* operations.redirect({ token: started }, "/b", 1)
          // A late answer of the first attempt.
          yield* operations.settle({ token: started }, Result.succeed({ _tag: "Committed", href: "/a" }))
          yield* Effect.yieldNow
          expect(waiting.pollUnsafe()).toBeUndefined()
          yield* operations.settle({ token: started, redirects: 1 }, Result.succeed({ _tag: "Committed", href: "/b" }))
          expect(yield* Fiber.join(waiting)).toEqual({ _tag: "Committed", href: "/b" })
        }),
      ),
    ))
})
