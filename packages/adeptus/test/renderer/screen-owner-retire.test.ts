// Publishing another screen retires the owner of the work run for the screen before
// and closes it in the same step: an interruption of the publisher right then does not
// leave that work running.
import { Deferred, Effect, Fiber, MutableRef, Option } from "effect"
import { expect, it } from "vitest"
import { ScreenId } from "../../src/core/Ids"
import type { Screens as ScreensShape } from "../../src/core/router/screen/Screens"
import * as Screens from "../../src/core/router/screen/Screens"
import * as ScreenNames from "../../src/core/router/screen/ScreenNames"

it("closes the retired screen owner even when the publisher is interrupted as it publishes", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const screens: ScreensShape = yield* Screens.make(new URL("https://app.test/"), Option.none()).pipe(
          Effect.provide(ScreenNames.layer),
        )
        const ended = yield* Deferred.make<void>()
        yield* screens.forScreen(Effect.onInterrupt(Effect.never, () => Deferred.succeed(ended, undefined)))
        const gate = yield* Deferred.make<void>()
        const publisher = MutableRef.make(Option.none<Fiber.Fiber<void>>())
        const fiber = yield* Effect.forkChild(
          Effect.andThen(
            Deferred.await(gate),
            screens.publishWith((state) => {
              // Interrupted while the change is being made.
              const self = MutableRef.get(publisher)
              if (Option.isSome(self)) self.value.interruptUnsafe()
              return Option.some({ screen: { ...state.screen, screenId: ScreenId.make(99) } })
            }),
          ),
        )
        MutableRef.set(publisher, Option.some(fiber))
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.await(fiber)
        expect(screens.now().screen.screenId).toBe(99)
        const closed = yield* Effect.timeoutOption(Deferred.await(ended), "1 second")
        expect(Option.isSome(closed)).toBe(true)
      }),
    ),
  ))
