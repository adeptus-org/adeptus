// What `router.navigate` waits for: told once, by the attempt that speaks for it now.
import { Effect, Fiber, Option, Result } from "effect"
import { RouterInfo } from "../../src/core/Navigation"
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
            operations.awaitOperation("/a", (token) =>
              Effect.sync(() => {
                started = token
              }),
            ),
            { startImmediately: true },
          )
          yield* Effect.yieldNow
          yield* operations.redirect(RouterInfo.make({ token: Option.some(started) }), "/b", 1)
          // A late answer of the first attempt.
          yield* operations.settle(
            RouterInfo.make({ token: Option.some(started) }),
            Result.succeed({ _tag: "Committed", href: "/a" }),
          )
          yield* Effect.yieldNow
          expect(waiting.pollUnsafe()).toBeUndefined()
          yield* operations.settle(
            RouterInfo.make({ token: Option.some(started), redirects: 1 }),
            Result.succeed({ _tag: "Committed", href: "/b" }),
          )
          expect(yield* Fiber.join(waiting)).toEqual({ _tag: "Committed", href: "/b" })
        }),
      ),
    ))
})
