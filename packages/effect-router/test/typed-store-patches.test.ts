import { Cause, Effect, Exit, Option, Schema } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Store } from "../src/advanced"

const count = Store.key("count", Schema.Int)
const run = <A>(program: Effect.Effect<A, never, Store.Store>) => Effect.runPromise(Effect.provide(program, Store.layerMemory))

export function invalidPatchType(store: Store.StoreShape) {
  // @ts-expect-error A patch must yield the same type as its key.
  store.patch(count, () => "new")
}

it("validates an optimistic result before publishing it and every rebased result before a write", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  yield* store.set(count, 4)
  const before = yield* store.version(count.name)
  const invalid = yield* Effect.exit(store.patch(count, (n) => {
    expectTypeOf(n).toEqualTypeOf<number>()
    return n + 0.5
  }))
  expect(Exit.isFailure(invalid) && Cause.pretty(invalid.cause)).toContain("InvalidCacheWrite")
  expect(yield* store.version(count.name)).toEqual(before)
  expect(Option.getOrThrow(store.peek(count.name)).data).toBe(4)

  const pending = Option.getOrThrow(yield* store.patch(count, (n) => n / 2))
  const incompatible = yield* Effect.exit(store.set(count, 3))
  expect(Exit.isFailure(incompatible) && Cause.pretty(incompatible.cause)).toContain("InvalidCacheWrite")
  expect(yield* store.version(count.name)).toEqual(before)
  expect(Option.getOrThrow(store.peek(count.name)).data).toBe(2)
  yield* store.keep(count.name, pending)
  expect(Option.getOrThrow(store.peek(count.name)).data).toBe(2)
  expect(yield* store.version(count.name)).not.toEqual(before)
})))

it("retires an invalid later projection without losing independent patches on rollback", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  yield* store.set(count, 2)
  const first = Option.getOrThrow(yield* store.patch(count, (n) => n + 1))
  const dependent = Option.getOrThrow(yield* store.patch(count, (n) => n === 2 ? 0.5 : n + 6))
  const independent = Option.getOrThrow(yield* store.patch(count, (n) => n * 10))
  yield* store.keep(count.name, dependent)
  expect(Option.getOrThrow(store.peek(count.name)).data).toBe(90)
  yield* store.unpatch(count.name, first)
  expect(Option.getOrThrow(store.peek(count.name))).toEqual({ data: 20, stale: true })
  yield* store.keep(count.name, independent)
  const version = yield* store.version(count.name)
  yield* store.keep(count.name, dependent)
  expect(yield* store.version(count.name)).toBe(version)
  expect(Option.getOrThrow(store.peek(count.name)).data).toBe(20)
})))

it("keeps raw patches away from typed entries and retires optimistic changes when their base is revoked", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  yield* store.set(count, 2)
  let entered = false
  const wrong = yield* Effect.exit(store.patch(count.name, () => { entered = true; return "wrong" }))
  expect(Exit.isFailure(wrong)).toBe(true)
  expect(entered).toBe(false)
  const patch = Option.getOrThrow(yield* store.patch(count, (n) => n + 3))
  yield* store.revoke(count.name, yield* store.version(count.name))
  yield* store.set(count, 8)
  yield* store.keep(count.name, patch)
  expect(Option.getOrThrow(store.peek(count.name)).data).toBe(8)
})))
