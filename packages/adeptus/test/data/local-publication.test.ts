import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Option, PubSub, Random, Ref, Schema, SchemaGetter } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import * as Caches from "../../src/cache"
import { Store } from "../../src/advanced"

const storage = Effect.provide(KeyValueStore.layerMemory)
const options = { schema: Schema.String, lifetime: { freshFor: 60_000, usableFor: 60_000 } }
const key = Store.key("item", Schema.String)
const gated = Effect.fnUntraced(function* (target: string) {
  const kv = yield* KeyValueStore.KeyValueStore
  const paused = yield* Deferred.make<void>()
  const resume = yield* Deferred.make<void>()
  const armed = yield* Ref.make(false)
  const writes = yield* Ref.make<ReadonlyArray<string>>([])
  const adapter = KeyValueStore.KeyValueStore.of({
    ...kv,
    set: (name, value) =>
      Effect.gen(function* () {
        if (name === target && (yield* Ref.get(armed))) {
          yield* Deferred.succeed(paused, undefined)
          yield* Deferred.await(resume)
        }
        yield* Ref.update(writes, (xs) => [...xs, name])
        yield* kv.set(name, value)
      }),
  })
  const cache = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, adapter))
  return {
    cache,
    writes: Ref.get(writes),
    arm: Ref.set(armed, true),
    paused: Deferred.await(paused),
    resume: Deferred.succeed(resume, undefined),
  }
})

for (const operation of ["set", "revoke"]) {
  it.effect(`a ${operation} and all retired projections become visible together`, () =>
    Effect.gen(function* () {
      const { cache, arm, paused, resume } = yield* gated("adeptus-v2:0::version:summary")
      yield* cache.adopt(key.name, "old", options)
      yield* cache.adopt("summary", "old summary", { ...options, builtFrom: [key.name] })
      yield* cache.adopt("page", "old page", { ...options, builtFrom: ["summary"] })
      const snapshot = () => [key.name, "summary", "page"].map((name) => Option.getOrUndefined(cache.peek(name))?.data)
      const updates = yield* cache.changes
      const batches = yield* cache.expirations
      const reservation = yield* cache.reserve(key.name)
      yield* arm
      const write = yield* Effect.forkChild(
        operation === "set" ? cache.set(key, "new") : Effect.asVoid(reservation.revoke()),
      )
      yield* paused
      // A concurrent validator can see the new storage token before the batch is
      // complete. It must not evict one member of the previous memory snapshot.
      const check = yield* Effect.forkChild(cache.holds(key.name, Schema.String), { startImmediately: true })
      const during = snapshot()
      const early = yield* PubSub.takeUpTo(updates, 10)
      yield* resume
      yield* Fiber.join(write)
      yield* Fiber.join(check)
      expect(during).toEqual(["old", "old summary", "old page"])
      expect(early).toEqual([])
      expect(snapshot()).toEqual([operation === "set" ? "new" : undefined, undefined, undefined])
      expect(yield* PubSub.takeUpTo(updates, 10)).toEqual([key.name])
      expect(yield* PubSub.takeUpTo(batches, 10)).toMatchObject([{ cause: "dependency", keys: ["summary", "page"] }])
    }).pipe(storage),
  )
}

it.effect("an unrelated key can publish while a single-key storage write waits", () =>
  Effect.gen(function* () {
    const { cache, arm, paused, resume } = yield* gated("adeptus-v2:0::version:item")
    yield* arm
    const first = yield* Effect.forkChild(cache.adopt(key.name, "one", options))
    yield* paused
    const second = yield* Effect.forkChild(cache.adopt("other", "two", options), { startImmediately: true })
    const visible = cache.peek("other")
    yield* resume
    yield* Fiber.join(first)
    yield* Fiber.join(second)
    expect(Option.getOrUndefined(visible)?.data).toBe("two")
  }).pipe(storage),
)

it.effect("expiry during a suspended update codec wins without replaying the callback", () =>
  Effect.gen(function* () {
    const encoding = yield* Deferred.make<void>()
    const resume = yield* Deferred.make<void>()
    const schema = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((s) => s),
        encode: SchemaGetter.transformEffect((s) =>
          s === "old!"
            ? Effect.as(Effect.andThen(Deferred.succeed(encoding, undefined), Deferred.await(resume)), s)
            : Effect.succeed(s),
        ),
      }),
    )
    const cache = yield* Caches.make
    const typed = Store.key(key.name, schema)
    yield* cache.adopt(key.name, "old", { ...options, schema, tags: ["catalog"] })
    const changes = yield* cache.changes
    const calls: string[] = []
    const updating = yield* Effect.forkChild(
      cache.update(typed, (s) => {
        calls.push(s)
        return s + "!"
      }),
    )
    yield* Deferred.await(encoding)
    const expiry = yield* Effect.forkChild(cache.expire(["catalog"]), { startImmediately: true })
    const during = cache.peek(key.name)
    yield* Deferred.succeed(resume, undefined)
    yield* Fiber.join(updating)
    yield* Fiber.join(expiry)
    expect(Option.isNone(during)).toBe(true)
    expect(calls).toEqual(["old"])
    expect(yield* PubSub.takeUpTo(changes, 10)).toEqual([])
    expect(yield* cache.holds(key.name, schema)).toBe(false)
  }).pipe(storage),
)

it.effect("a queued expiry goes before later independent writers", () =>
  Effect.gen(function* () {
    const { cache, arm, paused, resume, writes } = yield* gated("adeptus-v2:0::version:item")
    yield* arm
    const first = yield* Effect.forkChild(cache.adopt(key.name, "one", options))
    yield* paused
    const expiry = yield* Effect.forkChild(cache.expire(["catalog"]), { startImmediately: true })
    const later = yield* Effect.forEach(["a", "b", "c"], (name) =>
      Effect.forkChild(cache.adopt(name, name, options), { startImmediately: true }),
    )
    yield* resume
    yield* Fiber.join(first)
    yield* Fiber.join(expiry)
    yield* Effect.forEach(later, Fiber.join)
    const log = yield* writes
    const batch = log.indexOf("adeptus-v2:0::expiry:catalog")
    expect(batch).toBeGreaterThan(log.indexOf("adeptus-v2:0::version:item"))
    for (const name of ["a", "b", "c"]) expect(log.indexOf("adeptus-v2:0::version:" + name)).toBeGreaterThan(batch)
  }).pipe(storage),
)

it.effect("interrupting a queued expiry reopens admission to independent writers", () =>
  Effect.gen(function* () {
    const { cache, arm, paused, resume, writes } = yield* gated("adeptus-v2:0::version:item")
    yield* arm
    const first = yield* Effect.forkChild(cache.adopt(key.name, "one", options))
    yield* paused
    const expiry = yield* Effect.forkChild(cache.expire(["canceled"]), { startImmediately: true })
    yield* Fiber.interrupt(expiry)
    const second = yield* Effect.forkChild(cache.adopt("other", "two", options), { startImmediately: true })
    const visible = cache.peek("other")
    yield* resume
    yield* Fiber.join(first)
    yield* Fiber.join(second)
    yield* cache.expire(["other"])
    expect(Option.getOrUndefined(visible)?.data).toBe("two")
    expect(yield* writes).not.toContain("adeptus-v2:0::expiry:canceled")
    expect(Option.isNone(cache.peek("other"))).toBe(true)
  }).pipe(storage),
)

it.effect("two codecs can request expiry concurrently without holding publication permits", () =>
  Effect.gen(function* () {
    const cache = yield* Caches.make
    const ready = yield* Deferred.make<void>()
    const count = yield* Ref.make(0)
    const schema = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((s) => s),
        encode: SchemaGetter.transformEffect((s) =>
          Effect.gen(function* () {
            if ((yield* Ref.updateAndGet(count, (n) => n + 1)) === 2) yield* Deferred.succeed(ready, undefined)
            yield* Deferred.await(ready)
            yield* cache.expire(["tag-" + s])
            return s
          }),
        ),
      }),
    )
    const accepted = yield* Effect.forEach(["one", "two"], (s) => cache.adopt(s, s, { ...options, schema }), {
      concurrency: "unbounded",
    })
    expect(accepted).toEqual([true, true])
    expect(yield* Ref.get(count)).toBe(2)
  }).pipe(storage),
)

it.effect("an input changed during projection encoding rejects the prepared adoption", () =>
  Effect.gen(function* () {
    const cache = yield* Caches.make
    yield* cache.adopt(key.name, "old", options)
    const schema = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((s) => s),
        encode: SchemaGetter.transformEffect((s) => Effect.as(cache.adopt(key.name, "new", options), s)),
      }),
    )
    const updates = yield* cache.changes
    const accepted = yield* cache.adopt("summary", "old summary", { ...options, schema, builtFrom: [key.name] })
    expect(accepted).toBe(false)
    expect(Option.isNone(cache.peek("summary"))).toBe(true)
    expect(yield* PubSub.takeUpTo(updates, 10)).toEqual([key.name])
  }).pipe(storage),
)

// Exercise publication through the real storage port, including the release paths.
it.effect(
  "sixty schedules of independent writes, batches and interruptions preserve exclusion",
  () =>
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore
      const active = yield* Ref.make({ writes: 0, batches: 0, overlap: false })
      const adapter = KeyValueStore.KeyValueStore.of({
        ...kv,
        set: (name, value) => {
          const batch = name.startsWith("adeptus-v2:0::expiry:")
          if (!batch && !name.startsWith("adeptus-v2:0::version:")) return kv.set(name, value)
          const field = batch ? "batches" : "writes"
          return Effect.acquireUseRelease(
            Ref.update(active, (s) => ({
              ...s,
              [field]: s[field] + 1,
              overlap: s.overlap || s.batches > 0 || (batch && s.writes > 0),
            })),
            () => Effect.andThen(Effect.sleep("1 millis"), kv.set(name, value)),
            () => Ref.update(active, (s) => ({ ...s, [field]: s[field] - 1 })),
          )
        },
      })
      const cache = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, adapter))
      for (let seed = 1; seed <= 60; seed++) {
        const order = yield* Random.shuffle(Array.from({ length: 12 }, (_, i) => i)).pipe(Random.withSeed(seed))
        const work = yield* Effect.forEach(order, (i) =>
          Effect.forkChild(
            i % 4 === 0
              ? Effect.asVoid(cache.expire(["batch-" + i]))
              : Effect.asVoid(cache.adopt("direct-" + i, String(seed), options)),
            { startImmediately: true },
          ),
        )
        const interrupt = yield* Effect.forkChild(Fiber.interruptAll(work.slice(2, 5)))
        yield* TestClock.adjust("30 millis")
        yield* Fiber.join(interrupt)
        for (const [i, fiber] of work.entries()) {
          if (i < 2 || i >= 5) yield* Fiber.join(fiber)
        }
        expect(yield* Ref.get(active), "seed " + seed).toEqual({ writes: 0, batches: 0, overlap: false })
      }
    }).pipe(storage),
  30000,
)
