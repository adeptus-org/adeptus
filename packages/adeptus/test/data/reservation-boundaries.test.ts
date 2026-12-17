import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, HashMap, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { tagOf } from "../../src/core/query/Key"
import { Query } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"

const options = { schema: Schema.String, lifetime: { freshFor: 60000, usableFor: 120000 } }
const items = Query.define("items", {
  args: { id: Schema.Number },
  success: Schema.String,
  fetch: () => Effect.succeed("first"),
})
const page = Store.key("page", Schema.String)
const read = { schema: Schema.String, force: false, staleMillis: 60000, load: Effect.succeed("miss") }
const shared = Effect.gen(function* () {
  const backend = Context.get(yield* Layer.build(Cache.atomicMemory), Cache.AtomicStorage)
  const session = (storage: Cache.AtomicStorage["Service"]) => {
    const layer = Cache.atomic(Layer.succeed(Cache.AtomicStorage, storage))
    return Effect.flatMap(Layer.build(Store.ports(layer)), (ports) => Effect.provide(Store.fromPorts, ports))
  }
  const open = session(backend)
  const paused = yield* Deferred.make<void>()
  const resume = yield* Deferred.make<void>()
  const gated = session({
    ...backend,
    commit: (batch) =>
      HashMap.size(batch.writes)
        ? Effect.andThen(
            Deferred.succeed(paused, undefined),
            Effect.andThen(Deferred.await(resume), backend.commit(batch)),
          )
        : backend.commit(batch),
  })
  const invalidate = Effect.provide(
    items.invalidateAll,
    yield* Layer.build(Store.ports(Cache.atomic(Layer.succeed(Cache.AtomicStorage, backend)))),
  )
  return { open, gated, paused: Deferred.await(paused), resume: Deferred.succeed(resume, undefined), invalidate }
})

// A member cannot publish from a summary that the publication itself retires.
for (const [mode, layer] of [
  ["text", undefined],
  ["cold text", undefined],
  ["memory", Cache.memory],
  ["none", Cache.none],
  ["atomic", Cache.atomic(Cache.atomicMemory)],
] as const) {
  for (const edge of ["exact", "family", "independent"]) {
    it.effect(`${mode}: replacing a member using its ${edge} observer`, () =>
      Effect.gen(function* () {
        const store = layer
          ? yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
          : yield* Cache.make
        const member = yield* items.keyOfEffect({ id: 1 })
        yield* store.adopt(member, "original", options)
        const summary = yield* store.reserve(
          page.name,
          edge === "family" ? { queries: ["items"] } : { keys: [edge === "exact" ? member : "other"] },
        )
        yield* summary.adopt("summary", options)
        const writer = mode === "cold text" ? yield* Cache.make : store
        const before = yield* writer.version(member)
        const attempt = yield* writer.reserve(member, { keys: [page.name] })
        const decision = yield* attempt.adopt("next", options)
        const changed = before !== (yield* writer.version(member))
        const data = mode === "none" ? undefined : (yield* writer.read(member, read)).data
        const independent = edge === "independent"
        expect({ decision, changed, data }).toEqual({
          decision: independent ? (mode === "none" ? "Delivered" : "Stored") : "Rejected",
          changed: independent,
          data: mode === "none" ? undefined : independent ? "next" : "original",
        })
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    )
  }
}

// A fresh writer invalidates the family before submission, between planning
// and commit, or after acknowledgement. A fourth session verifies reuse.
for (const timing of ["pending", "committing", "stored"]) {
  for (const seeded of [false, true]) {
    for (const declaration of ["implicit", "explicit", "unrelated"]) {
      for (const target of ["member", "projection"]) {
        it.effect(`atomic: family expiry with ${timing} ${target} (seeded=${seeded}, ${declaration})`, () =>
          Effect.gen(function* () {
            const { open, gated, paused, resume, invalidate } = yield* shared
            const a = yield* open
            const b = yield* open
            const member = yield* items.keyOfEffect({ id: 1 })
            if (seeded) yield* a.adopt(member, "base", options)
            const resultKey = target === "member" ? member : page.name
            const writer = timing === "committing" ? yield* gated : a
            const pending = yield* writer.reserve(resultKey, {
              keys: target === "member" ? [] : [member],
              ...(declaration === "explicit" ? { tags: [tagOf("items")] } : {}),
            })
            const expire = declaration === "unrelated" ? Effect.asVoid(b.expire([tagOf("other")])) : invalidate
            const submit = pending.adopt("late", options)
            const decision = yield* Effect.gen(function* () {
              if (timing === "pending") {
                yield* expire
                return yield* submit
              }
              if (timing === "stored") {
                const result = yield* submit
                yield* expire
                return result
              }
              const fiber = yield* Effect.forkChild(submit)
              yield* paused
              yield* expire
              yield* resume
              return yield* Fiber.join(fiber)
            })
            const cold = yield* open
            expect([decision, (yield* cold.read(resultKey, read)).data]).toEqual([
              declaration === "unrelated" || timing === "stored" ? "Stored" : "Rejected",
              declaration === "unrelated" ? "late" : "miss",
            ])
          }),
        )
      }
    }
  }
}

for (const [mode, layer] of [
  ["memory", Cache.memory],
  ["none", Cache.none],
  ["atomic", Cache.atomic(Cache.atomicMemory)],
] as const) {
  it.effect(`${mode}: the first member cannot consume its own family through an intermediate entry`, () =>
    Effect.gen(function* () {
      const store = yield* Store.fromPorts
      const key = yield* items.keyOfEffect({ id: 1 })
      const observer = yield* store.reserve("list", { queries: ["items"] })
      expect(yield* observer.adopt("empty", options)).toBe(mode === "none" ? "Delivered" : "Stored")
      const attempt = yield* store.reserve(key, { keys: ["list"] })
      expect(yield* attempt.adopt("cycle", options)).toBe("Rejected")
      expect(yield* store.version(key)).toBe("")
    }).pipe(Effect.provide(Store.ports(layer))),
  )

  for (const target of ["exact", "member"]) {
    it.effect(`${mode}: first ${target} reservation observes family expiry but ignores sibling writes`, () =>
      Effect.gen(function* () {
        const store = yield* Store.fromPorts
        const member = yield* items.keyOfEffect({ id: 1 })
        const sibling = yield* items.keyOfEffect({ id: 2 })
        const pending = yield* target === "member"
          ? store.reserve(member)
          : store.reserve("summary", { keys: [member] })
        yield* store.adopt(sibling, "sibling", options)
        expect(yield* pending.check).toBe(true)
        yield* items.invalidateAll
        expect(yield* pending.check).toBe(false)
        expect(yield* pending.revoke()).toBe(false)
      }).pipe(Effect.provide(Store.ports(layer))),
    )
  }
}

for (const [mode, layer] of [
  ["memory", Cache.memory],
  ["atomic", Cache.atomic(Cache.atomicMemory)],
] as const) {
  for (const edge of ["exact", "family"]) {
    it.effect(`${mode}: replacing a projection detaches the previous ${edge} observation on invalidateAll`, () =>
      Effect.gen(function* () {
        const store = yield* Store.fromPorts
        const member = yield* items.keyOfEffect({ id: 1 })
        const pending = yield* store.reserve(page.name, edge === "exact" ? { keys: [member] } : { queries: ["items"] })
        expect(yield* pending.adopt("derived", options)).toBe("Stored")
        expect(yield* store.adopt(page.name, "independent", options)).toBe(true)
        yield* items.invalidateAll
        expect((yield* store.read(page.name, read)).data).toBe("independent")
      }).pipe(Effect.provide(Store.ports(layer))),
    )
  }
}
