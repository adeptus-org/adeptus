import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Schema, SchemaGetter } from "effect"
import { TestClock } from "effect/testing"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import { tagOf } from "../../src/core/query/Key"

const options = { schema: Schema.String, lifetime: { freshFor: 60000, usableFor: 120000 } }
const key = Store.key("page", Schema.String)
const modes = [
  ["memory", Cache.memoryWith({ idleTime: "1 second" })],
  ["atomic", Cache.atomic(Cache.atomicMemory)],
] as const

const sharedSessions = Effect.gen(function* () {
  const backend = Context.get(yield* Layer.build(Cache.atomicMemory), Cache.AtomicStorage)
  const layer = Cache.atomic(Layer.succeed(Cache.AtomicStorage, backend))
  const open = Effect.flatMap(Layer.build(Store.ports(layer)), (ports) => Effect.provide(Store.fromPorts, ports))
  return open
})

for (const [mode, layer] of modes) {
  for (const change of ["tag", "source", "direct", "unrelated"]) {
    for (const idle of [false, true]) {
      it.effect(`${mode}: input validity after ${change} expiry (collect=${idle})`, () =>
        Effect.gen(function* () {
          const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
          yield* store.adopt("source", "v1", options)
          yield* store.adopt("input", "derived", { ...options, tags: ["tag"], builtFrom: ["source"] })
          const reservation = yield* store.reserve(key.name, { keys: ["input"] })
          if (idle) yield* TestClock.adjust("3 seconds")
          yield* store.expire([change === "direct" ? "input" : change])
          const decision = yield* reservation.adopt("stale", { ...options, builtFrom: ["input"] })
          const answer = yield* store.read(key.name, {
            schema: Schema.String,
            force: false,
            staleMillis: 60000,
            load: Effect.succeed("miss"),
          })
          expect([decision, answer.data]).toEqual(change === "unrelated" ? ["Stored", "stale"] : ["Rejected", "miss"])
        }),
      )
    }
  }
}

for (const [mode, layer] of [...modes, ["remote atomic", undefined] as const]) {
  const kinds = ["known tag", "known query", "repeated tag", "unrelated"]
  if (layer) kinds.push("local input")
  for (const kind of kinds) {
    for (const timing of ["before", "during"]) {
      it.effect(`${mode}: expire ${kind} ${timing} encoding`, () =>
        Effect.gen(function* () {
          const open = layer
            ? Effect.flatMap(Layer.build(Store.ports(layer)), (ports) => Effect.provide(Store.fromPorts, ports))
            : yield* sharedSessions
          const store = yield* open
          const writer = layer ? store : yield* open
          const encoding = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          const schema = Schema.String.pipe(
            Schema.decodeTo(Schema.String, {
              decode: SchemaGetter.transform((s) => s),
              encode: SchemaGetter.transformEffect((s) =>
                Effect.as(Effect.andThen(Deferred.succeed(encoding, undefined), Deferred.await(release)), s),
              ),
            }),
          )
          const reservation = yield* store.reserve(
            key.name,
            kind === "known query"
              ? { queries: ["catalog"] }
              : kind === "local input"
                ? { keys: ["catalog"] }
                : { tags: ["catalog"] },
          )
          const expire =
            kind === "local input"
              ? writer.invalidate("catalog")
              : writer.expire([kind === "known query" ? tagOf("catalog") : kind === "unrelated" ? "other" : "catalog"])
          const shipment = { ...options, schema, ...(kind === "repeated tag" ? { tags: ["catalog"] } : {}) }
          const expected = kind === "unrelated" ? "Stored" : "Rejected"
          if (timing === "before") {
            yield* expire
            yield* Deferred.succeed(release, undefined)
            expect(yield* reservation.adopt("old", shipment)).toBe(expected)
            return
          }
          const pending = yield* Effect.forkChild(reservation.adopt("old", shipment))
          yield* Deferred.await(encoding)
          yield* expire
          yield* Deferred.succeed(release, undefined)
          expect(yield* Fiber.join(pending)).toBe(expected)
        }),
      )
    }
  }
}
for (const change of ["replace", "revoke", "expire", "unrelated"]) {
  it.effect(`none: pending delivery observes input ${change}`, () =>
    Effect.gen(function* () {
      const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(Cache.none)))
      yield* store.adopt("input", "base", options)
      const before = yield* store.version("input")
      const pending = yield* store.reserve(key.name, { keys: ["input"] })
      if (change === "replace") yield* store.adopt("input", "new", options)
      if (change === "revoke") yield* (yield* store.reserve("input")).revoke()
      if (change === "expire") yield* store.expire(["input"])
      if (change === "unrelated") yield* store.expire(["other"])
      const decision = yield* pending.adopt("page", { ...options, builtFrom: ["input"] })
      const changed = before !== (yield* store.version("input"))
      expect({ changed, decision }).toEqual(
        change === "unrelated" ? { changed: false, decision: "Delivered" } : { changed: true, decision: "Rejected" },
      )
    }),
  )
}

it.effect("memory: pending inputs keep their whole graph without retaining any payload", () =>
  Effect.gen(function* () {
    const layer = Cache.memoryWith({ idleTime: "1 second" })
    const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
    yield* store.adopt("root", "base", { ...options, tags: ["catalog"] })
    yield* store.adopt("middle", "derived", { ...options, builtFrom: ["root"] })
    yield* store.adopt("input", "derived", { ...options, builtFrom: ["middle"] })
    const inputs = ["root", "middle", "input"]
    const revisions = yield* Effect.forEach(inputs, store.version)
    yield* Effect.scoped(
      Effect.gen(function* () {
        const pending = yield* store.reserve(key.name, { keys: ["input"] })
        yield* TestClock.adjust("4 seconds")
        for (const input of inputs) expect(store.peek(input)._tag).toBe("None")
        expect(yield* Effect.forEach(inputs, store.version)).toEqual(revisions)
        expect(yield* pending.check).toBe(true)
        yield* store.expire(["catalog"])
        expect(yield* pending.check).toBe(false)
      }),
    )
    yield* TestClock.adjust("3 seconds")
    expect(yield* Effect.forEach(inputs, store.version)).toEqual(["", "", ""])
  }),
)

for (const operation of ["replace", "unchanged"]) {
  it.effect(`none: preserve input revisions across idle sweeps through check and revoke (${operation})`, () =>
    Effect.gen(function* () {
      const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(Cache.none)))
      yield* store.adopt("input", "base", options)
      const before = yield* store.version("input")
      const pending = yield* store.reserve(key.name, { keys: ["input"] })
      if (operation === "replace") yield* store.adopt("input", "new", options)
      yield* TestClock.adjust("11 minutes")
      expect(yield* store.version("input")).not.toBe("")
      expect((yield* store.version("input")) === before).toBe(operation === "unchanged")
      expect(yield* pending.check).toBe(operation === "unchanged")
      expect(yield* pending.revoke()).toBe(operation === "unchanged")
      yield* TestClock.adjust("11 minutes")
      expect(yield* store.version("input")).toBe("")
    }),
  )
}

for (const expired of ["catalog", tagOf("items"), "additional", "unrelated"]) {
  it.effect(`atomic: a cold reader honors both reserved and adopted names after expiring ${expired}`, () =>
    Effect.gen(function* () {
      const open = yield* sharedSessions
      const writer = yield* open
      const pending = yield* writer.reserve(key.name, { tags: ["catalog"], queries: ["items"] })
      expect(yield* pending.adopt("answer", { ...options, tags: ["additional"] })).toBe("Stored")
      yield* (yield* open).expire([expired])
      const cold = yield* open
      const answer = yield* cold.read(key.name, {
        schema: Schema.String,
        force: false,
        staleMillis: 60000,
        load: Effect.succeed("miss"),
      })
      expect(answer.data).toBe(expired === "unrelated" ? "answer" : "miss")
    }),
  )
}

for (const change of ["source", "tag", "other"]) {
  for (const idle of [false, true]) {
    it.effect(`memory: input validity after set on ${change} (collect=${idle})`, () =>
      Effect.gen(function* () {
        const layer = Cache.memoryWith({ idleTime: "1 second" })
        const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
        yield* store.adopt("source", "v1", options)
        yield* store.adopt("input", "derived", { ...options, tags: ["tag"], builtFrom: ["source"] })
        const pending = yield* store.reserve(key.name, { keys: ["input"] })
        if (idle) yield* TestClock.adjust("3 seconds")
        yield* store.set(Store.key(change, Schema.String), "v2")
        expect(yield* pending.adopt("answer", options)).toBe(change === "other" ? "Stored" : "Rejected")
      }),
    )
  }
}
