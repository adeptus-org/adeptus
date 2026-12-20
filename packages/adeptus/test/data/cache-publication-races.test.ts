import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, HashMap, Layer, Ref, Scope, Exit, Schema, SchemaGetter } from "effect"
import { TestClock } from "effect/testing"
import { KeyValueStore } from "effect/persistence"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"

const key = Store.key("lesson", Schema.String)
const options = { schema: Schema.String, lifetime: { freshFor: 60000, usableFor: 120000 } }
const read = { schema: Schema.String, staleMillis: 60000, force: false, load: Effect.succeed("miss") }
type Backend = Cache.AtomicStorage["Service"]
const memory = Effect.map(Layer.build(Cache.atomicMemory), Context.get(Cache.AtomicStorage))
const session = Effect.fnUntraced(function* (storage: Backend) {
  const cache = Cache.atomic(Layer.succeed(Cache.AtomicStorage, storage))
  const ports = yield* Layer.build(Store.ports(cache))
  return yield* Effect.provide(Store.fromPorts, ports)
})

const summary = Store.key("summary", Schema.String)

const dashboard = Store.key("dashboard", Schema.String)

// A still remembers summary -> lesson. B has already replaced summary with
// an independent revision. A can observe the new revision by reserving its inputs.
for (const change of ["expire", "set", "adopt", "unchanged"]) {
  it.effect(`a stale intermediate edge cannot retire a newer dashboard on ${change}`, () =>
    Effect.gen(function* () {
      const backend = yield* memory
      const a = yield* session(backend)
      const b = yield* session(backend)
      yield* a.adopt(key.name, "base", options)
      yield* a.adopt(summary.name, "derived", { ...options, builtFrom: [key.name] })
      yield* b.adopt(summary.name, "independent", options)
      expect(yield* a.adopt(dashboard.name, "new dashboard", { ...options, builtFrom: [summary.name] })).toBe(true)
      const before = yield* session(backend)
      expect((yield* before.read(dashboard.name, read)).data).toBe("new dashboard")
      if (change === "expire") yield* a.expire([key.name])
      if (change === "set") yield* a.set(key, "changed")
      if (change === "adopt") yield* a.adopt(key.name, "changed", options)
      const cold = yield* session(backend)
      expect([(yield* cold.read(summary.name, read)).data, (yield* cold.read(dashboard.name, read)).data]).toEqual([
        "independent",
        "new dashboard",
      ])
    }),
  )
}

for (const fault of ["read", "validate", "write"]) {
  it.effect(`checked update propagates a backend error during ${fault}`, () =>
    Effect.gen(function* () {
      const backend = yield* memory
      const armed = yield* Ref.make(false)
      const error = new Cache.CacheStorageError({ key: key.name, operation: "get", cause: "offline" })
      const a = yield* session({
        ...backend,
        read: (name) =>
          Effect.flatMap(Ref.get(armed), (active) =>
            active && fault === "read" ? Effect.fail(error) : backend.read(name),
          ),
        commit: (batch) =>
          Effect.flatMap(Ref.get(armed), (active) =>
            active && fault === (HashMap.size(batch.writes) ? "write" : "validate")
              ? Effect.fail(error)
              : backend.commit(batch),
          ),
      })
      yield* a.adopt(key.name, "base", options)
      yield* Ref.set(armed, true)
      let calls = 0
      const result = yield* a.mutations
        .update(key, (value) => {
          calls++
          return value + "!"
        })
        .pipe(Effect.catch((cause) => Effect.succeed(cause)))
      expect(result).toBe(error)
      expect(calls).toBe(fault === "write" ? 1 : 0)
      expect(a.peek(key.name)).toMatchObject({ value: { data: "base" } })
    }),
  )
}

for (const change of ["tag", "key", "unrelated"]) {
  it.effect(`a shipped answer cannot borrow a later expiry stamp during encoding (${change})`, () =>
    Effect.gen(function* () {
      const backend = yield* memory
      const a = yield* session(backend)
      const b = yield* session(backend)
      const encoding = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const schema = Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform((s) => s),
          encode: SchemaGetter.transformEffect((s) =>
            Effect.as(Effect.andThen(Deferred.succeed(encoding, undefined), Deferred.await(resume)), s),
          ),
        }),
      )
      const reservation = yield* a.reserve(key.name)
      const pending = yield* Effect.forkChild(reservation.adopt("shipped", { ...options, schema, tags: ["catalog"] }))
      yield* Deferred.await(encoding)
      yield* b.expire([change === "tag" ? "catalog" : change === "key" ? key.name : "other"])
      yield* Deferred.succeed(resume, undefined)
      const accepted = yield* Fiber.join(pending)
      const cold = yield* session(backend)
      expect([accepted, (yield* cold.read(key.name, read)).data]).toEqual(
        change === "unrelated" ? ["Stored", "shipped"] : ["Rejected", "miss"],
      )
    }),
  )
}

for (const change of ["adopt", "revoke", "set", "unchanged"]) {
  it.effect(`an absent-version reservation cannot be reused after memory collection (${change})`, () =>
    Effect.gen(function* () {
      const ports = yield* Layer.build(Store.ports(Cache.memoryWith({ idleTime: "1 second" })))
      const a = yield* Effect.provide(Store.fromPorts, ports)
      const reservation = yield* a.reserve(key.name)
      if (change === "adopt") yield* a.adopt(key.name, "new", options)
      if (change === "revoke") yield* (yield* a.reserve(key.name)).revoke()
      if (change === "set") yield* a.set(key, "new")
      const immediate = yield* reservation.check
      yield* TestClock.adjust("3 seconds")
      const accepted = yield* reservation.adopt("late", options)
      expect({ immediate, accepted }).toEqual({
        immediate: change === "unchanged",
        accepted: change === "unchanged" ? "Stored" : "Rejected",
      })
    }),
  )
}

for (const prefix of ["evidence", "version", "unrelated"]) {
  it.effect(`one text writer cannot destroy an independent payload named ${prefix}:lesson`, () =>
    Effect.gen(function* () {
      const a = yield* Cache.make
      const other = Store.key(`${prefix}:lesson`, Schema.String)
      yield* a.adopt(other.name, "independent", options)
      yield* a.adopt(key.name, "base", options)
      const cold = yield* Cache.make
      expect((yield* cold.read(other.name, read)).data).toBe("independent")
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  )
}

// Removing a value should never remove another key's revision or tag stamp.
for (const adapter of ["text", "atomic"]) {
  it.effect(`revoking a distinct key cannot reset a conditional write guard (${adapter})`, () =>
    Effect.gen(function* () {
      const a = yield* adapter === "text" ? Cache.make : session(yield* memory)
      const reservation = yield* a.reserve(key.name)
      yield* a.adopt(key.name, "new", options)
      expect(yield* (yield* a.reserve("version:lesson")).revoke()).toBe(true)
      expect(yield* reservation.adopt("late", options)).toBe("Rejected")
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  )

  it.effect(`revoking a distinct key cannot undo tag expiry (${adapter})`, () =>
    Effect.gen(function* () {
      const backend = yield* memory
      const make = adapter === "text" ? Cache.make : session(backend)
      const a = yield* make
      yield* a.adopt(key.name, "obsolete", { ...options, tags: ["catalog"] })
      const b = yield* make
      yield* b.expire(["catalog"])
      expect(yield* a.holds(key.name, Schema.String)).toBe(false)
      expect(yield* (yield* b.reserve("expiry:catalog")).revoke()).toBe(true)
      const cold = yield* make
      expect((yield* cold.read(key.name, read)).data).toBe("miss")
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  )
}

for (const [mode, layer] of [
  ["memory", Cache.memoryWith({ idleTime: "1 second" })],
  ["none", Cache.none],
  ["atomic", Cache.atomic(Cache.atomicMemory)],
] as const) {
  it.effect(`a closed or spent reservation cannot publish (${mode})`, () =>
    Effect.gen(function* () {
      const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
      const escaped = yield* Effect.scoped(store.reserve(key.name))
      expect(yield* escaped.check).toBe(false)
      expect(yield* escaped.adopt("escaped", options)).toBe("Rejected")
      const live = yield* store.reserve(key.name)
      expect(yield* live.adopt("one", options)).toBe(mode === "none" ? "Delivered" : "Stored")
      expect(yield* live.revoke()).toBe(false)
      expect(yield* live.check).toBe(false)
      const previous = yield* store.reserve("empty")
      yield* store.rotate("other")
      yield* store.rotate("")
      expect(yield* previous.revoke()).toBe(false)
    }),
  )
  it.effect(`a relevant expiry fences suspended work on an absent key (${mode})`, () =>
    Effect.gen(function* () {
      const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
      const live = yield* store.reserve(key.name, { tags: ["catalog"] })
      yield* store.expire(["catalog"])
      yield* TestClock.adjust("6 minutes")
      expect(yield* live.adopt("obsolete", { ...options, tags: ["catalog"] })).toBe("Rejected")
    }),
  )
}

it.effect("collection drops bytes independently of a pending revision and reclaims it after release", () =>
  Effect.gen(function* () {
    const ports = yield* Layer.build(Store.ports(Cache.memoryWith({ idleTime: "1 second" })))
    const store = yield* Effect.provide(Store.fromPorts, ports)
    yield* store.adopt(key.name, "old", options)
    yield* Effect.scoped(
      Effect.gen(function* () {
        const held = yield* store.reserve(key.name)
        const empty = yield* store.reserve("absent")
        yield* store.adopt("unrelated", "other", options)
        yield* TestClock.adjust("3 seconds")
        expect(store.peek(key.name)._tag).toBe("None")
        expect(yield* store.version("unrelated")).toBe("")
        expect(yield* held.check).toBe(true)
        expect(yield* empty.check).toBe(true)
        expect(yield* store.version(key.name)).toBe(held.version)
        expect(held.version).not.toBe("")
      }),
    )
    yield* TestClock.adjust("3 seconds")
    expect(yield* store.version(key.name)).toBe("")
  }),
)

it.effect("a current alternative edge still invalidates through a stale branch", () =>
  Effect.gen(function* () {
    const backend = yield* memory
    const a = yield* session(backend)
    const b = yield* session(backend)
    yield* a.adopt(key.name, "base", options)
    yield* a.adopt(summary.name, "derived", { ...options, builtFrom: [key.name] })
    yield* b.adopt(summary.name, "independent", options)
    yield* a.adopt(dashboard.name, "dashboard", { ...options, builtFrom: [summary.name, key.name] })
    yield* a.expire([key.name])
    const cold = yield* session(backend)
    expect((yield* cold.read(summary.name, read)).data).toBe("independent")
    expect((yield* cold.read(dashboard.name, read)).data).toBe("miss")
  }),
)

it.effect("closing the scope while encoding withdraws permission to submit", () =>
  Effect.gen(function* () {
    const backend = yield* memory
    const store = yield* session(backend)
    const suspended = yield* Deferred.make<void>()
    const resume = yield* Deferred.make<void>()
    const schema = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((s) => s),
        encode: SchemaGetter.transformEffect((s) =>
          Effect.as(Effect.andThen(Deferred.succeed(suspended, undefined), Deferred.await(resume)), s),
        ),
      }),
    )
    const scope = yield* Scope.fork(yield* Scope.Scope)
    const reserved = yield* Scope.provide(store.reserve(key.name), scope)
    const pending = yield* Effect.forkChild(reserved.adopt("late", { ...options, schema }))
    yield* Deferred.await(suspended)
    yield* Scope.close(scope, Exit.void)
    yield* Deferred.succeed(resume, undefined)
    expect(yield* Fiber.join(pending)).toBe("Rejected")
    expect(yield* store.version(key.name)).toBe("")
  }),
)

it.effect("a known tag does not put unrelated expiry markers in the publication read set", () =>
  Effect.gen(function* () {
    const backend = yield* memory
    const b = yield* session(backend)
    const a = yield* session({
      ...backend,
      commit: (batch) =>
        HashMap.size(batch.writes)
          ? Effect.andThen(b.expire(["unrelated"]), backend.commit(batch))
          : backend.commit(batch),
    })
    const reservation = yield* a.reserve(key.name, { tags: ["catalog"] })
    expect(yield* reservation.adopt("answer", { ...options, tags: ["catalog"] })).toBe("Stored")
  }),
)

it.effect("text addresses separate arbitrary partitions and opaque names from legacy records", () =>
  Effect.gen(function* () {
    const kv = yield* KeyValueStore.KeyValueStore
    yield* kv.set("adeptus:version:lesson", "9.old")
    const a = yield* Cache.make
    expect(yield* a.version("lesson")).toBe("")
    yield* a.rotate("🏔:a")
    yield* a.adopt("b:version:lesson", "left", options)
    const b = yield* Cache.make
    yield* b.rotate("🏔:a:b")
    yield* b.adopt("version:lesson", "right", options)
    const cold = yield* Cache.make
    yield* cold.rotate("🏔:a")
    expect((yield* cold.read(Store.DataKey.make("b:version:lesson"), read)).data).toBe("left")
    expect(yield* kv.get("adeptus:version:lesson")).toBe("9.old")
  }).pipe(Effect.provide(KeyValueStore.layerMemory)),
)
