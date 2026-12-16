import { Effect, MutableRef, Random } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { instanceId, tabIdFor } from "../src/InstanceId"

it.effect("uses the supplied Clock and Random and reuses a stored tab identity after a reload", () =>
  Effect.gen(function* () {
    const saved = MutableRef.make<string | null>(null)
    const storage = () => ({
      getItem: () => MutableRef.get(saved),
      setItem: (_key: string, id: string) => MutableRef.set(saved, id),
    })
    yield* TestClock.setTime(123)
    const first = yield* tabIdFor(storage).pipe(Random.withSeed("tab"))
    expect(first).toMatch(/^tab-123-[a-z0-9]{4}$/)
    expect(yield* instanceId("tab").pipe(Random.withSeed("tab"))).toBe(first)
    yield* TestClock.adjust(50)
    expect(yield* tabIdFor(storage)).toBe(first)
    expect(yield* instanceId("popout")).toMatch(/^popout-173-[a-z0-9]{4}$/)
  }),
)

it.effect("a blocked storage read or write still gives the tab one usable identity", () =>
  Effect.gen(function* () {
    const denied = (): never => {
      throw new Error("blocked")
    }
    const expected = yield* instanceId("tab").pipe(Random.withSeed(42))
    expect(yield* tabIdFor(denied).pipe(Random.withSeed(42))).toBe(expected)
    expect(yield* tabIdFor(() => ({ getItem: () => null, setItem: denied })).pipe(Random.withSeed(42))).toBe(expected)
  }),
)
