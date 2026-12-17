import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, HashMap, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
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
  const layer = Cache.atomic(Layer.succeed(Cache.AtomicStorage, backend))
  return Effect.flatMap(Layer.build(Store.ports(layer)), (ports) => Effect.provide(Store.fromPorts, ports))
})

// source -> items(1) -> page. The page observes the family, not just items(1).
for (const writer of ["warm", "fresh"]) {
  for (const change of ["replace", "expire", "tag", "other"]) {
    for (const stage of ["pending", "stored"]) {
      it.effect(`atomic: ${writer} writer applies ${change} before reading ${stage} family projection`, () =>
        Effect.gen(function* () {
          const open = yield* shared
          const a = yield* open
          const b = writer === "warm" ? a : yield* open
          const member = yield* items.keyOfEffect({ id: 1 })
          yield* a.adopt("source", "v1", options)
          yield* a.adopt(member, "derived", { ...options, builtFrom: ["source"], tags: ["catalog"] })
          const pending = yield* a.reserve(page.name, { queries: ["items"] })
          if (stage === "stored") expect(yield* pending.adopt("from v1", options)).toBe("Stored")
          if (change === "replace") yield* b.adopt("source", "v2", options)
          else yield* b.expire([change === "tag" ? "catalog" : change === "expire" ? "source" : "other"])
          const cold = yield* open
          const valid = yield* cold.holds(member, Schema.String)
          const stayed = stage === "stored" || (yield* pending.adopt("from v1", options)) === "Stored"
          const answer = yield* cold.read(page.name, read)
          expect({ valid, stayed, data: answer.data }).toEqual({
            valid: change === "other",
            stayed: stage === "stored" || change === "other",
            data: change === "other" ? "from v1" : "miss",
          })
        }),
      )
    }
  }
}

for (const [mode, layer] of [
  ["memory", Cache.memoryWith({ idleTime: "1 second" })],
  ["none", Cache.none],
] as const) {
  for (const idle of [false, true]) {
    for (const change of ["source", "tag", "member", "other"]) {
      it.effect(`${mode}: pending family after ${change} expiry (idle=${idle})`, () =>
        Effect.gen(function* () {
          const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
          const member = yield* items.keyOfEffect({ id: 1 })
          yield* store.adopt("source", "v1", options)
          yield* store.adopt(member, "derived", { ...options, builtFrom: ["source"], tags: ["catalog"] })
          const pending = yield* store.reserve(page.name, { queries: ["items"] })
          if (idle) yield* TestClock.adjust(mode === "none" ? "11 minutes" : "3 seconds")
          yield* store.expire([change === "tag" ? "catalog" : change === "member" ? member : change])
          const current = yield* pending.check
          const decision = yield* pending.adopt("from v1", options)
          expect({ current, decision }).toEqual({
            current: change === "other",
            decision: change === "other" ? (mode === "none" ? "Delivered" : "Stored") : "Rejected",
          })
        }),
      )
    }
  }
}

// Hold the projection after its last read, while another session commits.
for (const change of ["source", "tag", "member", "other"]) {
  it.effect(`atomic: competing ${change} change before family commit`, () =>
    Effect.gen(function* () {
      const backend = Context.get(yield* Layer.build(Cache.atomicMemory), Cache.AtomicStorage)
      const open = (storage: Cache.AtomicStorage["Service"]) =>
        Effect.flatMap(Layer.build(Store.ports(Cache.atomic(Layer.succeed(Cache.AtomicStorage, storage)))), (ports) =>
          Effect.provide(Store.fromPorts, ports),
        )
      const paused = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const seed = yield* open(backend)
      const member = yield* items.keyOfEffect({ id: 1 })
      yield* seed.adopt("source", "v1", options)
      yield* seed.adopt(member, "derived", { ...options, builtFrom: ["source"], tags: ["catalog"] })
      const a = yield* open({
        ...backend,
        commit: (batch) =>
          HashMap.size(batch.writes)
            ? Effect.andThen(
                Deferred.succeed(paused, undefined),
                Effect.andThen(Deferred.await(release), backend.commit(batch)),
              )
            : backend.commit(batch),
      })
      const b = yield* open(backend)
      const pending = yield* a.reserve(page.name, { queries: ["items"] })
      const publishing = yield* Effect.forkChild(pending.adopt("from v1", options))
      yield* Deferred.await(paused)
      yield* b.expire([change === "member" ? member : change === "tag" ? "catalog" : change])
      yield* Deferred.succeed(release, undefined)
      const decision = yield* Fiber.join(publishing)
      const cold = yield* open(backend)
      const memberValid = yield* cold.holds(member, Schema.String)
      const result = yield* cold.read(page.name, read)
      expect({ decision, memberValid, data: result.data }).toEqual(
        change === "other"
          ? { decision: "Stored", memberValid: true, data: "from v1" }
          : { decision: "Rejected", memberValid: false, data: "miss" },
      )
    }),
  )
}

it.effect("a replacement detaches former inputs and tags without losing its new family edges", () =>
  Effect.gen(function* () {
    const open = yield* shared
    const a = yield* open
    const member = yield* items.keyOfEffect({ id: 1 })
    yield* a.adopt("source", "v1", options)
    yield* a.adopt(member, "old", { ...options, builtFrom: ["source"], tags: ["old-tag"] })
    const b = yield* open
    yield* b.adopt("other", "v2", options)
    expect(yield* b.adopt(member, "new", { ...options, builtFrom: ["other"] })).toBe(true)
    const pending = yield* b.reserve(page.name, { queries: ["items"] })
    yield* a.expire(["source", "old-tag"])
    expect(yield* pending.adopt("from v2", options)).toBe("Stored")
    expect((yield* (yield* open).read(page.name, read)).data).toBe("from v2")
    yield* (yield* open).expire(["other"])
    expect((yield* (yield* open).read(page.name, read)).data).toBe("miss")
    const fresh = yield* a.reserve(page.name, { queries: ["items"] })
    expect(yield* fresh.adopt("refreshed", options)).toBe("Stored")
    yield* (yield* open).expire(["other"])
    expect((yield* (yield* open).read(page.name, read)).data).toBe("refreshed")
  }),
)

it.effect("a cold writer reaches a second family through a family observer", () =>
  Effect.gen(function* () {
    const open = yield* shared
    const a = yield* open
    yield* a.adopt("source", "v1", options)
    yield* a.adopt(yield* items.keyOfEffect({ id: 1 }), "item", { ...options, builtFrom: ["source"] })
    const summary = yield* a.reserve("query:summaries:1", { queries: ["items"] })
    expect(yield* summary.adopt("summary", options)).toBe("Stored")
    const pending = yield* a.reserve(page.name, { queries: ["summaries"] })
    yield* (yield* open).expire(["source"])
    expect(yield* pending.check).toBe(false)
  }),
)

it.effect("a family pin keeps only evidence and releases it with the last reservation", () =>
  Effect.gen(function* () {
    const layer = Cache.memoryWith({ idleTime: "1 second" })
    const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
    const member = yield* items.keyOfEffect({ id: 1 })
    yield* store.adopt("source", "v1", options)
    yield* store.adopt(member, "derived", { ...options, builtFrom: ["source"] })
    yield* store.adopt("query:other:1", "independent", options)
    const version = yield* store.version(member)
    expect(version).not.toBe("")
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* store.reserve(page.name, { queries: ["items"] })
        yield* TestClock.adjust("3 seconds")
        expect(store.peek(member)._tag).toBe("None")
        expect(store.peek("source")._tag).toBe("None")
        expect(yield* store.version(member)).toBe(version)
        expect(yield* store.version("query:other:1")).toBe("")
      }),
    )
    yield* TestClock.adjust("3 seconds")
    expect(yield* store.version(member)).toBe("")
    expect(yield* store.version("source")).toBe("")
  }),
)

for (const [mode, layer] of [
  ["memory", Cache.memoryWith({ idleTime: "1 second" })],
  ["none", Cache.none],
] as const) {
  it.effect(`${mode}: a visible page observes an idle member after the reservation closes`, () =>
    Effect.gen(function* () {
      const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
      const member = yield* items.keyOfEffect({ id: 1 })
      yield* store.adopt("source", "v1", options)
      yield* store.adopt(member, "derived", { ...options, builtFrom: ["source"] })
      yield* store.retainWhile((key) => key === page.name)
      const pending = yield* store.reserve(page.name, { queries: ["items"] })
      expect(yield* pending.adopt("from v1", options)).toBe(mode === "none" ? "Delivered" : "Stored")
      const version = yield* store.version(page.name)
      yield* TestClock.adjust(mode === "none" ? "11 minutes" : "3 seconds")
      yield* store.expire(["unrelated"])
      expect(store.peek(member)._tag).toBe("None")
      expect(yield* store.version(page.name)).toBe(version)
      yield* store.expire(["source"])
      expect(yield* store.version(page.name)).not.toBe(version)
    }),
  )
}
