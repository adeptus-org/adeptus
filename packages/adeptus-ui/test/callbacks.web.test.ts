// @vitest-environment happy-dom
import { Deferred, Effect, Exit, Scope, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { handlers } from "@ui-sdk/core/renderer"
import { Dialog, readPartState, resolvePart, Switch } from "../src/index"

it("runs the Effect a callback returns, as the change happens", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const checked = yield* SubscriptionRef.make(false)
        const toggle = yield* Switch.make({
          id: "effect-callback",
          defaultChecked: false,
          onCheckedChange: (value) => SubscriptionRef.set(checked, value),
        })
        toggle.instance.api.setChecked(true)
        expect(yield* SubscriptionRef.get(checked)).toBe(true)
      }),
    ),
  ))

it("interrupts a callback's Effect when the control's scope closes", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const interrupted = yield* Deferred.make<void>()
      const scope = yield* Scope.make()
      const toggle = yield* Scope.provide(
        Switch.make({
          id: "effect-interrupt",
          defaultChecked: false,
          onCheckedChange: () =>
            Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
              Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined)),
            ),
        }),
        scope,
      )
      toggle.instance.api.setChecked(true)
      yield* Deferred.await(started)
      yield* Scope.close(scope, Exit.void)
      yield* Deferred.await(interrupted)
    }),
  ))

it("waits on the Effect a part's action returns and keeps its failure", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const release = yield* Deferred.make<void, string>()
        const dialog = yield* Dialog.make({ id: "effect-action", defaultOpen: true })
        const action = () => Deferred.await(release)
        const close = () => resolvePart(dialog, "close", { action }).part
        handlers(close()).click?.(new Event("click"))
        expect(readPartState(dialog, "close", { action }).pending).toBe(true)
        yield* Deferred.fail(release, "offline")
        yield* Effect.promise(() => expect.poll(() => readPartState(dialog, "close", { action }).pending).toBe(false))
        expect(readPartState(dialog, "close", { action }).error).toBe("offline")
        expect(dialog.instance.api.isOpen()).toBe(true)
      }),
    ),
  ))
