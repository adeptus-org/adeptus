import { Effect, Exit } from "effect"
import { expect, it } from "@effect/vitest"
import { Toast } from "../src/components/toast"

it.effect("adds toasts to a queue of its own as Effects", () =>
  Effect.gen(function* () {
    const toasts = yield* Toast.makeToaster()
    const saved = yield* toasts.success("Saved")
    const failed = yield* toasts.error({ title: "Could not save" })
    expect(toasts.toaster.toasts().map(({ id, type }) => [id, type])).toEqual([
      [failed, "error"],
      [saved, "success"],
    ])
    expect(yield* toasts.update(saved, { title: "Saved twice" })).toBe(true)
    yield* toasts.dismiss(saved)
    expect(toasts.toaster.toasts().map(({ id }) => id)).toEqual([failed])
    yield* toasts.dismissAll
    expect(toasts.toaster.toasts()).toEqual([])
  }),
)

it.effect("follows an Effect from loading to its outcome without changing it", () =>
  Effect.gen(function* () {
    const toasts = yield* Toast.makeToaster()
    const types = () => toasts.toaster.toasts().map(({ type, title }) => [type, title])

    const value = yield* Effect.succeed(3).pipe(
      toasts.track({ loading: "Saving", success: (n: number) => `Saved ${n}` }),
    )
    expect(value).toBe(3)
    yield* Effect.promise(() => Promise.resolve())
    expect(types()).toEqual([["success", "Saved 3"]])
    yield* toasts.dismissAll

    const exit = yield* Effect.exit(
      Effect.fail("offline").pipe(toasts.track({ loading: "Saving", error: "Not saved" })),
    )
    expect(exit).toEqual(Exit.fail("offline"))
    yield* Effect.promise(() => Promise.resolve())
    expect(types()).toEqual([["error", "Not saved"]])
  }),
)

it.effect("shows the shared queue that a region without a toaster reads", () =>
  Effect.gen(function* () {
    const id = yield* Toast.info("Shared")
    expect(Toast.toaster.toasts().some((toast) => toast.id === id)).toBe(true)
    yield* Toast.dismissAll
  }),
)
