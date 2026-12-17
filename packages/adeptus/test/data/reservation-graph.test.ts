import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Schema, SchemaGetter } from "effect"
import { Query } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import { tagOf } from "../../src/core/query/Key"

const options = { schema: Schema.String, lifetime: { freshFor: 60000, usableFor: 120000 } }
const items = Query.define("items", {
  args: { id: Schema.Number },
  success: Schema.String,
  fetch: () => Effect.succeed("first"),
})
const page = Store.key("page", Schema.String)
const read = { schema: Schema.String, force: false, staleMillis: 60000, load: Effect.succeed("miss") }
const modes = [
  ["memory", Cache.memory],
  ["atomic", Cache.atomic(Cache.atomicMemory)],
  ["none", Cache.none],
] as const

// A family observation should follow a member just as a retained one-shot
// projection does when the same member expires after publication.
for (const [mode, layer] of modes) {
  for (const change of ["replace", "revoke", "expire", "other"]) {
    it.effect(`${mode}: pending page after ${change} of an indirect input`, () =>
      Effect.gen(function* () {
        const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
        yield* store.adopt("source", "v1", options)
        yield* store.adopt("input", "from v1", { ...options, builtFrom: ["source"] })
        const pending = yield* store.reserve(page.name, { keys: ["input"] })
        const before = yield* store.version("source")
        if (change === "replace") yield* store.adopt("source", "v2", options)
        if (change === "revoke") yield* (yield* store.reserve("source")).revoke()
        if (change === "expire") yield* store.expire(["source"])
        if (change === "other") yield* store.adopt("other", "v2", options)
        const changed = before !== (yield* store.version("source"))
        const decision = yield* pending.adopt("from v1", { ...options, builtFrom: ["input"] })
        expect({ changed, decision }).toEqual({
          changed: change !== "other",
          decision: change === "other" ? (mode === "none" ? "Delivered" : "Stored") : "Rejected",
        })
      }),
    )
  }
  for (const change of ["member", "family", "other"]) {
    for (const timing of ["pending", "published"]) {
      for (const operation of ["adopt", "revoke"]) {
        it.effect(`${mode}: ${timing} query family ${operation} after expiring ${change}`, () =>
          Effect.gen(function* () {
            const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
            const member = yield* items.keyOfEffect({ id: 1 })
            yield* store.adopt(member, "first", options)
            yield* store.retainWhile((name) => name === page.name)
            const pending = yield* store.reserve(page.name, { queries: ["items"] })
            const target = change === "member" ? member : change === "family" ? tagOf("items") : "other"
            if (timing === "pending") yield* store.expire([target])
            const result =
              operation === "adopt" ? (yield* pending.adopt("old", options)) !== "Rejected" : yield* pending.revoke()
            if (timing === "pending") {
              expect(result).toBe(change === "other")
              return
            }
            expect(result).toBe(true)
            const before = yield* store.version(page.name)
            yield* store.expire([target])
            const changed = before !== (yield* store.version(page.name))
            if (mode === "none" || operation === "revoke") expect(changed).toBe(change !== "other")
            else expect((yield* store.read(page.name, read)).data).toBe(change === "other" ? "old" : "miss")
          }),
        )
      }
    }
  }
}

const shared = Effect.gen(function* () {
  const backend = Context.get(yield* Layer.build(Cache.atomicMemory), Cache.AtomicStorage)
  const layer = Cache.atomic(Layer.succeed(Cache.AtomicStorage, backend))
  return Effect.flatMap(Layer.build(Store.ports(layer)), (ports) => Effect.provide(Store.fromPorts, ports))
})

for (const change of ["expire", "replace", "revoke", "other"]) {
  for (const stage of ["pending", "encoding", "stored"]) {
    it.effect(`atomic: remote ${change} during ${stage} only affects family observers`, () =>
      Effect.gen(function* () {
        const open = yield* shared
        const a = yield* open
        const b = yield* open
        const member = yield* items.keyOfEffect({ id: 1 })
        const sibling = yield* items.keyOfEffect({ id: 2 })
        const family = tagOf("items")
        const exact = yield* a.reserve(sibling, { tags: [family] })
        const pending = yield* a.reserve(page.name, { queries: ["items"] })
        const mutate = Effect.gen(function* () {
          if (change === "expire") yield* b.expire([member])
          if (change === "replace") yield* b.adopt(member, "next", options)
          if (change === "revoke") yield* (yield* b.reserve(member)).revoke()
          if (change === "other") yield* b.expire(['query:items:other:{"id":1}'])
        })
        if (stage === "stored") {
          expect(yield* pending.adopt("old", options)).toBe("Stored")
          yield* mutate
          const cold = yield* open
          const wanted = change === "other" ? "old" : "miss"
          expect((yield* cold.read(page.name, read)).data).toBe(wanted)
          expect((yield* a.read(page.name, read)).data).toBe(wanted)
        } else if (stage === "pending") {
          yield* mutate
          expect(yield* pending.check).toBe(change === "other")
          expect(yield* pending.revoke()).toBe(change === "other")
        } else {
          const started = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          const schema = Schema.String.pipe(
            Schema.decodeTo(Schema.String, {
              decode: SchemaGetter.transform((s) => s),
              encode: SchemaGetter.transformEffect((s) =>
                Effect.as(Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(release)), s),
              ),
            }),
          )
          const writer = yield* Effect.forkChild(pending.adopt("old", { ...options, schema }))
          yield* Deferred.await(started)
          yield* mutate
          yield* Deferred.succeed(release, undefined)
          expect(yield* Fiber.join(writer)).toBe(change === "other" ? "Stored" : "Rejected")
        }
        expect(yield* exact.adopt("sibling", options)).toBe("Stored")
        expect((yield* a.read(sibling, read)).data).toBe("sibling")
      }),
    )
  }
}

for (const [mode, layer] of modes) {
  it.effect(`${mode}: changes travel from a query member through an intermediate projection`, () =>
    Effect.gen(function* () {
      const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
      const member = yield* items.keyOfEffect({ id: 1 })
      const input = yield* store.reserve("input", { queries: ["items"] })
      yield* input.adopt("derived", options)
      const pending = yield* store.reserve(page.name, { keys: ["input"] })
      expect(yield* pending.check).toBe(true)
      yield* store.adopt(member, "new", options)
      expect(yield* pending.check).toBe(false)
      expect(yield* pending.revoke()).toBe(false)
    }),
  )
}

for (const [mode, layer] of modes) {
  it.effect(`${mode}: a shipped family key has the same pending scope as a declared query`, () =>
    Effect.gen(function* () {
      const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
      const family = tagOf("items")
      const pending = yield* store.reserve(page.name, { keys: [family] })
      yield* store.expire([yield* items.keyOfEffect({ id: 1 })])
      expect(yield* pending.adopt("stale", { ...options, builtFrom: [family] })).toBe("Rejected")
    }),
  )
}

for (const [mode, layer] of modes) {
  it.effect(`${mode}: retiring a member through its own input fences a pending family observation`, () =>
    Effect.gen(function* () {
      const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
      const member = yield* items.keyOfEffect({ id: 1 })
      yield* store.adopt("source", "first", options)
      yield* store.adopt(member, "first", { ...options, builtFrom: ["source"] })
      const pending = yield* store.reserve(page.name, { queries: ["items"] })
      yield* store.adopt("source", "second", options)
      expect(yield* pending.check).toBe(false)
    }),
  )
}

// A one-shot answer may disclose its inputs only when it arrives.
for (const [mode, layer] of modes) {
  for (const declaration of ["early", "late"]) {
    for (const input of ["exact", "family", "family key"]) {
      for (const change of ["family expiry", "sibling write", "unrelated"]) {
        it.effect(`${mode}: ${declaration} ${input} revocation after ${change}`, () =>
          Effect.gen(function* () {
            const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
            const member = yield* items.keyOfEffect({ id: 1 })
            const sibling = yield* items.keyOfEffect({ id: 2 })
            const observed =
              input === "family" ? { queries: ["items"] } : { keys: [input === "exact" ? member : tagOf("items")] }
            const pending = yield* store.reserve(page.name, declaration === "early" ? observed : {})
            if (change === "family expiry") yield* store.expire([tagOf("items")])
            else yield* store.adopt(change === "sibling write" ? sibling : "other", "new", options)
            const accepted = yield* pending.revoke(declaration === "late" ? observed : {})
            expect(accepted).toBe(change === "unrelated" || (change === "sibling write" && input === "exact"))
          }),
        )
      }
    }
  }
}

for (const [mode, layer] of modes) {
  it.effect(`${mode}: unrelated expiry preserves an already refreshed exact input`, () =>
    Effect.gen(function* () {
      const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
      yield* store.adopt("source", "old", options)
      yield* store.expire(["source"])
      yield* store.adopt("source", "fresh", options)
      const pending = yield* store.reserve(page.name, { keys: ["source"] })
      yield* store.expire(["other"])
      expect(yield* pending.check).toBe(true)
      expect(yield* pending.revoke()).toBe(true)
    }),
  )
}
