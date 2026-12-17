import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, HashMap, Layer, Option, Ref, Schema } from "effect"
import { TestClock } from "effect/testing"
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
const lifetime = { freshFor: 900000000, usableFor: 900000000 }
const projection = { ...options, lifetime, builtFrom: [key.name] }

for (const change of ["expire tag", "replace input", "unchanged"]) {
  it.effect(`a missing intermediate payload keeps its dependency checks after ${change}`, () =>
    Effect.gen(function* () {
      const backend = yield* memory
      const a = yield* session(backend)
      const b = yield* session(backend)
      yield* a.adopt("source", "initial", options)
      // A shipped value may have no persistence schema.
      expect(yield* a.adopt(key.name, "derived", { lifetime, tags: ["catalog"], builtFrom: ["source"] })).toBe(true)
      expect(yield* a.adopt(summary.name, "summary", projection)).toBe(true)
      if (change === "expire tag") yield* b.expire(["catalog"])
      if (change === "replace input") yield* b.adopt("source", "next", options)
      const cold = yield* session(backend)
      const expected = change === "unchanged" ? "summary" : "miss"
      const disk = yield* cold.read(summary.name, read)
      expect(disk.data).toBe(expected)
    }),
  )
}

for (const change of ["expire tag", "replace input", "unchanged"]) {
  it.effect(`seven-day retention cutoff cannot revive a retired projection after ${change}`, () =>
    Effect.gen(function* () {
      const backend = yield* memory
      const a = yield* session(backend)
      const b = yield* session(backend)
      yield* a.adopt("source", "initial", options)
      yield* a.adopt(key.name, "derived", { ...options, lifetime, tags: ["catalog"], builtFrom: ["source"] })
      yield* TestClock.adjust("1 day")
      expect(yield* a.adopt(summary.name, "summary", projection)).toBe(true)
      if (change === "expire tag") yield* b.expire(["catalog"])
      if (change === "replace input") yield* b.adopt("source", "next", options)

      // Check validity without loading a replacement that would mask resurrection.
      const current = yield* a.holds(summary.name, Schema.String)
      yield* TestClock.adjust("6 days")
      const cold = yield* session(backend)
      const disk = yield* cold.read(summary.name, read)
      expect([current, disk.data]).toEqual(change === "unchanged" ? [true, "summary"] : [false, "miss"])
    }),
  )
}

for (const change of ["revoke", "expire", "adopt", "unchanged"]) {
  it.effect(`a local winner must still be current at landing after remote ${change}`, () =>
    Effect.gen(function* () {
      const backend = yield* memory
      const a = yield* session(backend)
      const b = yield* session(backend)
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const load = Effect.gen(function* () {
        const first = yield* Deferred.succeed(started, undefined)
        yield* Deferred.await(release)
        return first ? "pending" : "retried"
      })
      const pending = yield* Effect.forkChild(a.read(key.name, { ...read, load }))
      yield* Deferred.await(started)
      yield* a.adopt(key.name, "local", options)
      if (change === "revoke") yield* b.revoke(key.name, yield* b.version(key.name))
      if (change === "expire") yield* b.expire([key.name])
      if (change === "adopt") yield* b.adopt(key.name, "remote", options)
      yield* Deferred.succeed(release, undefined)
      const answer = yield* Fiber.join(pending)
      const current = yield* b.version(key.name)
      expect({ data: answer.data, current: answer.version === current }).toEqual({
        data: change === "unchanged" ? "local" : expect.not.stringMatching(/^local$/),
        current: true,
      })
    }),
  )
}

for (const fault of [false, true]) {
  it.effect(`tag expiry fences a load even with a failed landing marker read (fault=${fault})`, () =>
    Effect.gen(function* () {
      const backend = yield* memory
      const armed = yield* Ref.make(false)
      const a = yield* session({
        ...backend,
        read: (name) =>
          name.endsWith(":expiries")
            ? Effect.flatMap(Ref.getAndSet(armed, false), (fail) =>
                fail
                  ? Effect.fail(new Cache.CacheStorageError({ key: name, operation: "get", cause: "transient" }))
                  : backend.read(name),
              )
            : backend.read(name),
      })
      const b = yield* session(backend)
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const load = Effect.gen(function* () {
        const first = yield* Deferred.succeed(started, undefined)
        yield* Deferred.await(release)
        return first ? "obsolete" : "retried"
      })
      const pending = yield* Effect.forkChild(a.read(key.name, { ...read, tags: () => ["catalog"], load }))
      yield* Deferred.await(started)
      yield* b.expire(["catalog"])
      yield* Ref.set(armed, fault)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(pending)
      expect(yield* Ref.get(armed)).toBe(false)
      const cold = yield* session(backend)
      expect((yield* cold.read(key.name, read)).data).not.toBe("obsolete")
    }),
  )
}

for (const fault of ["malformed", "unreadable"]) {
  it.effect(`a load that starts with a ${fault} marker cannot publish its first answer`, () =>
    Effect.gen(function* () {
      const backend = yield* memory
      const first = yield* Ref.make(true)
      const a = yield* session({
        ...backend,
        read: (name) =>
          Effect.gen(function* () {
            if (name.endsWith(":expiries") && (yield* Ref.getAndSet(first, false))) {
              if (fault === "malformed") return "invalid"
              return yield* Effect.fail(new Cache.CacheStorageError({ key: name, operation: "get", cause: "offline" }))
            }
            return yield* backend.read(name)
          }),
      })
      const calls = yield* Ref.make(0)
      const load = Effect.map(
        Ref.updateAndGet(calls, (n) => n + 1),
        (n) => (n === 1 ? "uncertain" : "checked"),
      )
      yield* a.read(key.name, { ...read, load })
      const cold = yield* session(backend)
      expect((yield* cold.read(key.name, read)).data).toBe("checked")
    }),
  )
}

for (const operation of ["expire", "set", "update"]) {
  for (const conflicts of [0, 1, 4]) {
    it.effect(`unrelated expiry cannot silently discard ${operation} with ${conflicts} competing commits`, () =>
      Effect.gen(function* () {
        const backend = yield* memory
        const b = yield* session(backend)
        yield* b.adopt(key.name, "old", options)
        const remaining = yield* Ref.make(conflicts)
        const a = yield* session({
          ...backend,
          commit: (batch) =>
            Effect.gen(function* () {
              if (HashMap.size(batch.writes) && (yield* Ref.getAndUpdate(remaining, (n) => n - 1)) > 0)
                yield* b.expire(["unrelated"])
              return yield* backend.commit(batch)
            }),
        })
        yield* a.read(key.name, read)
        if (operation === "expire") yield* a.expire([key.name])
        else if (operation === "set") yield* a.set(key, "new")
        else yield* a.update(key, (value) => value + "!")
        const cold = yield* session(backend)
        expect((yield* cold.read(key.name, read)).data).toBe(
          operation === "expire" ? "miss" : operation === "set" ? "new" : "old!",
        )
      }),
    )
  }
}

for (const evidence of [undefined, "invalid"]) {
  it.effect(`a missing or corrupt proof cannot justify reuse (${evidence})`, () =>
    Effect.gen(function* () {
      const backend = yield* memory
      const a = yield* session(backend)
      yield* a.adopt(key.name, "lesson", options)
      expect(yield* a.adopt(summary.name, "summary", projection)).toBe(true)
      const cold = yield* session({
        ...backend,
        read: (name) => (name.endsWith(":evidence:lesson") ? Effect.succeed(evidence) : backend.read(name)),
      })
      expect((yield* cold.read(summary.name, read)).data).toBe("miss")
    }),
  )
}

it.effect("checked mutations distinguish acceptance, conflict and storage failure without replaying updates", () =>
  Effect.gen(function* () {
    const backend = yield* memory
    const reject = yield* Ref.make(false)
    const a = yield* session({
      ...backend,
      commit: (batch) =>
        Effect.gen(function* () {
          if (HashMap.size(batch.writes) && (yield* Ref.get(reject))) return false
          return yield* backend.commit(batch)
        }),
    })
    expect(yield* a.mutations.update(key, (value) => value)).toBe(false)
    expect(yield* a.mutations.expire(["other"])).toEqual(Option.some([]))
    // Persistence is opt-in. Establish a stored base before testing replacements.
    expect(yield* a.adopt(key.name, "base", options)).toBe(true)
    expect(yield* a.mutations.set(key, "original")).toBe(true)
    expect(yield* a.mutations.update(key, (value) => value + "!")).toBe(true)
    yield* Ref.set(reject, true)
    let calls = 0
    expect(
      yield* a.mutations.update(key, (value) => {
        calls++
        return value + "?"
      }),
    ).toBe(false)
    expect(calls).toBe(1)
    expect(yield* a.mutations.set(key, "rejected")).toBe(false)
    expect(yield* a.mutations.expire([key.name])).toEqual(Option.none())
    const cold = yield* session(backend)
    expect((yield* cold.read(key.name, read)).data).toBe("original!")
    const error = new Cache.CacheStorageError({ key: key.name, operation: "set", cause: "quota" })
    const down = yield* session({ ...backend, commit: () => Effect.fail(error) })
    expect(yield* Effect.flip(down.mutations.set(key, "failed"))).toBe(error)
    expect(yield* Effect.flip(down.mutations.expire([key.name]))).toBe(error)
  }),
)
