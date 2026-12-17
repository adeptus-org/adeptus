import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Option, Ref, Schema, SchemaGetter } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Store } from "../../src/advanced"
import * as Caches from "../../src/cache"

// Known counterexamples use it.effect.fails so a fix prompts removal of the marker.
// To expose the raw assertions, replace it.effect.fails with it.effect.
const key = Store.key("lesson", Schema.String)
const summary = Store.key("summary", Schema.String)
const options = { schema: Schema.String, lifetime: { freshFor: 60000, usableFor: 120000 } }
const read = { schema: Schema.String, staleMillis: 60000, force: false, load: Effect.succeed("miss") }
const storage = Effect.provide(KeyValueStore.layerMemory)

// Only the delayed session sees this gate. Both sessions use the same backing map.
const pair = Effect.fnUntraced(function* (target: string) {
  const kv = yield* KeyValueStore.KeyValueStore
  const paused = yield* Deferred.make<void>()
  const resume = yield* Deferred.make<void>()
  const slow = KeyValueStore.KeyValueStore.of({
    ...kv,
    set: (name, value) =>
      name === target
        ? Effect.andThen(
            Deferred.succeed(paused, undefined),
            Effect.andThen(Deferred.await(resume), kv.set(name, value)),
          )
        : kv.set(name, value),
  })
  const a = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, slow))
  const b = yield* Caches.make
  return { a, b, kv, paused: Deferred.await(paused), resume: Deferred.succeed(resume, undefined) }
})

for (const operation of ["adopt", "revoke"]) {
  it.effect.fails(`only one session can consume the same version when racing ${operation} against adopt`, () =>
    Effect.gen(function* () {
      const { a, b, paused, resume } = yield* pair("adeptus-v3:0::version:lesson")
      const left = yield* a.reserve(key.name)
      const right = yield* b.reserve(key.name)
      const first = yield* Effect.forkChild(
        operation === "adopt" ? Effect.map(left.adopt("A", options), (result) => result === "Stored") : left.revoke(),
      )
      yield* paused
      const second = yield* Effect.map(right.adopt("B", options), (result) => result === "Stored")
      yield* resume
      expect([yield* Fiber.join(first), second]).toEqual([false, true])
    }).pipe(storage),
  )
}

for (const operation of ["adopt", "revoke"]) {
  it.effect.fails(`a delayed payload cannot undo a later ${operation} in storage`, () =>
    Effect.gen(function* () {
      const { a, b, kv, paused, resume } = yield* pair("adeptus-v3:0::value:lesson")
      const first = yield* Effect.forkChild(a.adopt(key.name, "A", options))
      yield* paused
      const right = yield* b.reserve(key.name)
      const accepted = yield* operation === "adopt"
        ? Effect.map(right.adopt("B", options), (result) => result === "Stored")
        : right.revoke()
      yield* resume
      yield* Fiber.join(first)
      const raw = yield* kv.get("adeptus-v3:0::value:lesson")
      const cold = yield* Caches.make
      const result = yield* cold.read(key.name, read)
      expect({ accepted, obsoleteBytes: raw?.includes('"A"') ?? false, data: result.data }).toEqual({
        accepted: true,
        obsoleteBytes: false,
        data: operation === "adopt" ? "B" : "miss",
      })
    }).pipe(storage),
  )
}

const operations = ["set", "expire", "revoke", "adopt"] as const
const changeRemote = Effect.fnUntraced(function* (
  b: Effect.Success<typeof Caches.make>,
  operation: (typeof operations)[number],
) {
  if (operation === "set") yield* b.set(key, "new")
  else if (operation === "expire") yield* b.expire([key.name])
  else if (operation === "adopt") yield* b.adopt(key.name, "new", options)
  else yield* (yield* b.reserve(key.name)).revoke()
})

for (const operation of operations) {
  it.effect(`a stale local update cannot resurrect a base after remote ${operation}`, () =>
    Effect.gen(function* () {
      const a = yield* Caches.make
      const b = yield* Caches.make
      yield* a.adopt(key.name, "old", options)
      // No notification stream. Even a completed change must fence an older base.
      yield* changeRemote(b, operation)
      yield* a.update(key, () => {
        throw new Error("A stale base reached the application callback")
      })
      const cold = yield* Caches.make
      expect((yield* cold.read(key.name, read)).data).toBe(operation === "adopt" ? "new" : "miss")
    }).pipe(storage),
  )
}

// The codec starts both fibers. Neither inherits the parent's publication rights.
it.effect("an expiry from a codec waits for its sibling's storage write", () =>
  Effect.gen(function* () {
    const kv = yield* KeyValueStore.KeyValueStore
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const order = yield* Ref.make<ReadonlyArray<string>>([])
    const adapter = KeyValueStore.KeyValueStore.of({
      ...kv,
      set: (name, value) =>
        Effect.gen(function* () {
          if (name === "adeptus-v3:0::version:sibling") {
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(release)
            yield* Ref.update(order, (xs) => [...xs, "write"])
          }
          if (name === "adeptus-v3:0::expiry:other") yield* Ref.update(order, (xs) => [...xs, "expiry"])
          yield* kv.set(name, value)
        }),
    })
    const cache = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, adapter))
    const schema = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((s) => s),
        encode: SchemaGetter.transformEffect((s) =>
          Effect.gen(function* () {
            const sibling = yield* Effect.forkChild(cache.adopt("sibling", "value", options))
            yield* Deferred.await(entered)
            const expiry = yield* Effect.forkChild(cache.expire(["other"]), { startImmediately: true })
            yield* Deferred.succeed(release, undefined)
            yield* Fiber.join(sibling)
            yield* Fiber.join(expiry)
            return s
          }),
        ),
      }),
    )
    yield* cache.adopt(key.name, "outer", { ...options, schema })
    expect(yield* Ref.get(order)).toEqual(["write", "expiry"])
  }).pipe(storage),
)

it.effect("same-session conditional writers consume a version once", () =>
  Effect.gen(function* () {
    const a = yield* Caches.make
    const reservation = yield* a.reserve(key.name)
    const other = yield* a.reserve(key.name)
    const writes = yield* Effect.forEach([reservation, other], (attempt, i) => attempt.adopt(String(i), options), {
      concurrency: "unbounded",
    })
    expect(writes.filter((result) => result === "Stored")).toHaveLength(1)
  }).pipe(storage),
)

for (const operation of operations) {
  it.effect(`a load started before remote ${operation} cannot persist the old response`, () =>
    Effect.gen(function* () {
      const a = yield* Caches.make
      const b = yield* Caches.make
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const load = Effect.gen(function* () {
        const first = yield* Deferred.succeed(started, undefined)
        yield* Deferred.await(release)
        return first ? "old" : "retried"
      })
      const pending = yield* Effect.forkChild(a.read(key.name, { ...read, load }))
      yield* Deferred.await(started)
      yield* changeRemote(b, operation)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(pending)
      const cold = yield* Caches.make
      expect((yield* cold.read(key.name, read)).data).not.toBe("old")
    }).pipe(storage),
  )
}

for (const operation of operations) {
  it.effect(`warm and cold projections agree after remote ${operation} of their input`, () =>
    Effect.gen(function* () {
      const a = yield* Caches.make
      const b = yield* Caches.make
      yield* a.adopt(key.name, "old", options)
      yield* a.adopt(summary.name, "old summary", { ...options, builtFrom: [key.name] })
      yield* changeRemote(b, operation)
      const cold = yield* Caches.make
      const warmResult = yield* a.read(summary.name, read)
      const coldResult = yield* cold.read(summary.name, read)
      expect([warmResult.data, coldResult.data]).toEqual(["miss", "miss"])
    }).pipe(storage),
  )
}

for (const operation of operations) {
  it.effect(`warm and cold direct reads reject stale data after remote ${operation}`, () =>
    Effect.gen(function* () {
      const a = yield* Caches.make
      const b = yield* Caches.make
      yield* a.adopt(key.name, "old", options)
      yield* changeRemote(b, operation)
      const cold = yield* Caches.make
      const warmResult = yield* a.read(key.name, read)
      const coldResult = yield* cold.read(key.name, read)
      expect(warmResult.data).toBe(coldResult.data)
      expect(warmResult.data).not.toBe("old")
    }).pipe(storage),
  )
}

it.effect("update after remote tag expiry with unchanged key version", () =>
  Effect.gen(function* () {
    const a = yield* Caches.make
    const b = yield* Caches.make
    yield* a.adopt(key.name, "old", { ...options, tags: ["catalog"] })
    const before = yield* a.version(key.name)
    yield* b.expire(["catalog"])
    expect(yield* b.version(key.name)).toEqual(before)
    yield* a.update(key, (data) => data + "!")
    const cold = yield* Caches.make
    expect((yield* cold.read(key.name, read)).data).not.toBe("old!")
  }).pipe(storage),
)

it.effect("holds and update both reject a projection whose input changed remotely", () =>
  Effect.gen(function* () {
    const a = yield* Caches.make
    const b = yield* Caches.make
    yield* a.adopt(key.name, "old", options)
    yield* a.adopt(summary.name, "old summary", { ...options, builtFrom: [key.name] })
    const c = yield* Caches.make
    yield* c.read(summary.name, read)
    yield* b.adopt(key.name, "new", options)
    expect(yield* a.holds(summary.name, Schema.String)).toBe(false)
    yield* c.update(summary, () => {
      throw new Error("The old projection reached the application callback")
    })
    const cold = yield* Caches.make
    expect((yield* cold.read(summary.name, read)).data).toBe("miss")
  }).pipe(storage),
)

for (const operation of ["adopt", "update", "load"]) {
  it.effect(`a remote write during encoding fences a conditional ${operation}`, () =>
    Effect.gen(function* () {
      const a = yield* Caches.make
      const b = yield* Caches.make
      const encoding = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const schema = Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform((s) => s),
          encode: SchemaGetter.transformEffect((s) =>
            s === "stale"
              ? Effect.as(Effect.andThen(Deferred.succeed(encoding, undefined), Deferred.await(resume)), s)
              : Effect.succeed(s),
          ),
        }),
      )
      const typed = Store.key(key.name, schema)
      yield* a.adopt(key.name, "base", { ...options, schema })
      const reservation = yield* a.reserve(key.name)
      const attempts = yield* Ref.make(0)
      const pending = yield* Effect.forkChild(
        Effect.gen(function* () {
          if (operation === "adopt")
            return yield* Effect.map(
              reservation.adopt("stale", { ...options, schema }),
              (result) => result === "Stored",
            )
          if (operation === "update") return yield* a.update(typed, () => "stale")
          return yield* a.read(key.name, {
            ...read,
            schema,
            force: true,
            load: Ref.modify(attempts, (n) => [n === 0 ? "stale" : "retried", n + 1]),
          })
        }),
      )
      yield* Deferred.await(encoding)
      yield* b.adopt(key.name, "new", options)
      yield* Deferred.succeed(resume, undefined)
      const result = yield* Fiber.join(pending)
      if (operation === "adopt") expect(result).toBe(false)
      if (operation === "load") {
        expect(result).toMatchObject({ data: "new" })
        expect(yield* Ref.get(attempts)).toBe(1)
      }
      const cold = yield* Caches.make
      expect((yield* cold.read(key.name, read)).data).toBe("new")
    }).pipe(storage),
  )
}

for (const keep of [false, true]) {
  it.effect(`exhausting retries never revokes or overwrites a remote winner (keep=${keep})`, () =>
    Effect.gen(function* () {
      const a = yield* Caches.make
      const b = yield* Caches.make
      const attempts = yield* Ref.make(0)
      const result = yield* a.read(key.name, {
        ...read,
        load: Effect.gen(function* () {
          yield* Ref.update(attempts, (n) => n + 1)
          yield* b.adopt(key.name, "winner", { ...options, lifetime: { freshFor: 0, usableFor: 1000 } })
          return "obsolete"
        }),
        freshness: () => Option.some({ freshFor: 1000, staleFor: 1000, keep }),
      })
      expect(yield* Ref.get(attempts)).toBe(4)
      const cold = yield* Caches.make
      expect((yield* cold.read(key.name, read)).data).toBe("winner")
      expect(result).toMatchObject({ keep: false, storable: false })
    }).pipe(storage),
  )
}
