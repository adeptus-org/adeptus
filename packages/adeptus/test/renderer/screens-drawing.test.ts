// Who draws the router's state, what it was drawn with and which navigation took the
// screen are one record: a drawing reads it again after each drawer it calls, so a
// drawer added during a drawing is heard in it, and one taken out before its turn is not.
import { Effect, Option, Result } from "effect"
import { expect, it } from "vitest"
import { NavigationId } from "../../src/core/Ids"
import * as Screens from "../../src/core/router/screen/Screens"
import * as ScreenNames from "../../src/core/router/screen/ScreenNames"
import type { State } from "../../src/core/router/screen/State"

const made = Screens.make(new URL("https://app.test/"), Option.none()).pipe(Effect.provide(ScreenNames.layer))

it("hears a drawer added during a drawing in that drawing, and not one taken out before its turn", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const screens = yield* made
        const heard: Array<readonly [string, State]> = []
        const late = (state: State) => {
          heard.push(["late", state])
          return Result.succeed(undefined)
        }
        let stopRemoved = () => {}
        const first = (state: State) => {
          heard.push(["first", state])
          // Added and taken out while this drawing is under way.
          if (heard.length === 1) {
            screens.subscribeDrawer(late, false)
            stopRemoved()
          }
          return Result.succeed(undefined)
        }
        const removed = (state: State) => {
          heard.push(["removed", state])
          return Result.succeed(undefined)
        }
        screens.subscribeDrawer(first, false)
        stopRemoved = screens.subscribeDrawer(removed, false)
        yield* screens.publish({ linkFailure: null, pending: null })
        const drawn = screens.now()
        expect(heard).toEqual([
          ["first", drawn],
          ["late", drawn],
        ])
        // The next state is drawn for both, once.
        yield* screens.publish({ actions: {} })
        expect(heard.slice(2).map(([name]) => name)).toEqual(["first", "late"])
        expect(heard.slice(2).every(([, state]) => state === screens.now())).toBe(true)
      }),
    ),
  ))

it("lets only the newest navigation take the screen", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const screens = yield* made
        expect(yield* screens.lastShown).toBe(0)
        expect(yield* screens.claimScreen(NavigationId.make(2))).toBe(false)
        expect(yield* screens.claimScreen(NavigationId.make(1))).toBe(true)
        expect(yield* screens.lastShown).toBe(2)
      }),
    ),
  ))
