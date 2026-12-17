import { Deferred, Effect, Fiber, Option, Ref, Schema, Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { expect, it } from "@effect/vitest"
import { Store } from "../../src/advanced"
import * as Caches from "../../src/cache"

const withStorage = <A>(program: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore>) =>
  program.pipe(Effect.provide(KeyValueStore.layerMemory))
const key = Store.key("lesson", Schema.String)
const opts = { staleMillis: 5_000, force: false, schema: Schema.String }

it.effect("an invalidation during a no-store load cannot grant permission to persist that result", () =>
  withStorage(
    Effect.gen(function* () {
      const cache = yield* Caches.make
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const read = yield* Effect.forkChild(
        cache.read(key.name, {
          ...opts,
          tags: () => ["catalog"],
          freshness: () => Option.some({ freshFor: 0, staleFor: 0, keep: false }),
          load: Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(release)
            return "private"
          }),
        }),
      )
      yield* Deferred.await(started)
      yield* cache.expire(["catalog"])
      yield* Deferred.succeed(release, undefined)
      const result = yield* Fiber.join(read)
      const kv = yield* KeyValueStore.KeyValueStore
      const stored = yield* kv.get("adeptus-v2:0::value:lesson")
      expect({ keep: result.keep, leakedPrivateValue: stored?.includes("private") ?? false }).toEqual({
        keep: false,
        leakedPrivateValue: false,
      })
    }),
  ),
)

it.effect("a slow persistence read cannot restore data over a later cache.set", () =>
  withStorage(
    Effect.gen(function* () {
      const previous = yield* Caches.make
      yield* previous.read(key.name, { ...opts, load: Effect.succeed("disk v1") })
      const kv = yield* KeyValueStore.KeyValueStore
      const captured = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let armed = true
      // The first read of the value the storage kept answers only once the test lets it.
      const slow = KeyValueStore.KeyValueStore.of({
        ...kv,
        get: (name) =>
          kv.get(name).pipe(
            Effect.tap(() => {
              if (!armed || name !== "adeptus-v2:0::value:lesson") return Effect.void
              armed = false
              return Effect.andThen(Deferred.succeed(captured, undefined), Deferred.await(release))
            }),
          ),
      })
      const cache = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, slow))
      const read = yield* Effect.forkChild(cache.read(key.name, { ...opts, load: Effect.succeed("network") }))
      yield* Deferred.await(captured)
      yield* cache.set(key, "edit v2")
      yield* Deferred.succeed(release, undefined)
      const result = yield* Fiber.join(read)
      expect({ returned: result.data, inMemory: Option.getOrNull(cache.peek(key.name))?.data }).toEqual({
        returned: "edit v2",
        inMemory: "edit v2",
      })
    }),
  ),
)

it.effect("interrupting a write cannot leave updated memory and an accepted obsolete snapshot", () =>
  withStorage(
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore
      const started = yield* Deferred.make<void>()
      let armed = false
      const slow = KeyValueStore.KeyValueStore.of({
        ...kv,
        get: (name) =>
          kv.get(name).pipe(
            Effect.tap(() => {
              if (!armed || name !== "adeptus-v2:0::version:lesson") return Effect.void
              armed = false
              return Effect.andThen(Deferred.succeed(started, undefined), Effect.never)
            }),
          ),
      })
      const cache = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, slow))
      yield* cache.read(key.name, { ...opts, load: Effect.succeed("v1") })
      const old = yield* cache.version(key.name)
      armed = true
      const write = yield* Effect.forkChild(cache.set(key, "v2"))
      yield* Deferred.await(started)
      yield* Fiber.interrupt(write)
      const data = Option.getOrNull(cache.peek(key.name))?.data
      const acceptsOld = (yield* cache.version(key.name)) === old
      expect(data === "v2" && acceptsOld).toBe(false)
    }),
  ),
)

// The reader looks at the key's version as it opens the stored record (the first look),
// and again under the key's lock before memory takes it (the second): another cache
// over the same storage expires the record's tag before either, or while one waits.
it.effect.each([
  { pausedAt: 0, when: "before the read" },
  { pausedAt: 1, when: "while the read opens the record" },
  { pausedAt: 2, when: "while the read checks the record under the key's lock" },
])("a tag another cache expired over the same storage keeps out what was stored before ($when)", ({ pausedAt }) =>
  withStorage(
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore
      const tagged = { ...opts, staleMillis: 60_000, tags: () => ["catalog"] }
      const first = yield* Caches.make
      yield* first.read(key.name, { ...tagged, load: Effect.succeed("old") })
      const other = yield* Caches.make
      const paused = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const concurrent = pausedAt > 0
      let looks = 0
      // The reader's look at the key's version numbered `pausedAt` waits until the test lets it.
      const slow = KeyValueStore.KeyValueStore.of({
        ...kv,
        get: (name) =>
          Effect.gen(function* () {
            if (name === "adeptus-v2:0::version:lesson" && ++looks === pausedAt) {
              yield* Deferred.succeed(paused, undefined)
              yield* Deferred.await(resume)
            }
            return yield* kv.get(name)
          }),
      })
      const reader = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, slow))
      if (!concurrent) yield* other.expire(["catalog"])
      const read = yield* Effect.forkChild(reader.read(key.name, { ...tagged, load: Effect.succeed("new") }))
      if (concurrent) {
        yield* Deferred.await(paused)
        yield* other.expire(["catalog"])
        yield* Deferred.succeed(resume, undefined)
      }
      const result = yield* Fiber.join(read)
      const later = yield* reader.read(key.name, { ...tagged, load: Effect.succeed("new") })
      expect([result.data, later.data]).toEqual(["new", "new"])
    }),
  ),
)

it.effect("a tag another cache expired over the same storage makes old what memory holds of a key tagged with it", () =>
  withStorage(
    Effect.gen(function* () {
      const tagged = { ...opts, staleMillis: 60_000, tags: () => ["catalog"] }
      const holder = yield* Caches.make
      const other = yield* Caches.make
      yield* holder.read(key.name, { ...tagged, load: Effect.succeed("old") })
      expect((yield* holder.read(key.name, { ...tagged, load: Effect.succeed("unread") })).data).toBe("old")
      yield* other.expire(["catalog"])
      const after = yield* holder.read(key.name, { ...tagged, load: Effect.succeed("new") })
      const again = yield* holder.read(key.name, { ...tagged, load: Effect.succeed("unread") })
      expect([after.data, again.data]).toEqual(["new", "new"])
    }),
  ),
)

it.effect("a tag another cache expired while a read checks what memory holds makes that read load it again", () =>
  withStorage(
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore
      const tagged = { ...opts, staleMillis: 60_000, tags: () => ["catalog"] }
      const paused = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      let armed = false
      // Once armed, the holder's next read of the catalog epoch waits until the test lets it.
      const slow = KeyValueStore.KeyValueStore.of({
        ...kv,
        get: (name) =>
          Effect.gen(function* () {
            if (armed && name === "adeptus-v2:0::expiry:catalog") {
              armed = false
              yield* Deferred.succeed(paused, undefined)
              yield* Deferred.await(resume)
            }
            return yield* kv.get(name)
          }),
      })
      const holder = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, slow))
      const other = yield* Caches.make
      yield* holder.read(key.name, { ...tagged, load: Effect.succeed("old") })
      armed = true
      const read = yield* Effect.forkChild(holder.read(key.name, { ...tagged, load: Effect.succeed("new") }))
      yield* Deferred.await(paused)
      yield* other.expire(["catalog"])
      yield* Deferred.succeed(resume, undefined)
      expect((yield* Fiber.join(read)).data).toBe("new")
    }),
  ),
)

it.effect("a load in flight while another cache expires its tag over the same storage is loaded again", () =>
  withStorage(
    Effect.gen(function* () {
      const tagged = { ...opts, staleMillis: 60_000, tags: () => ["catalog"] }
      const loading = yield* Caches.make
      const other = yield* Caches.make
      const database = yield* Ref.make("old")
      const read = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let first = true
      // What the server has, read as the load asks; the first load answers only once the test lets it.
      const load = Effect.gen(function* () {
        const data = yield* Ref.get(database)
        if (first) {
          first = false
          yield* Deferred.succeed(read, undefined)
          yield* Deferred.await(release)
        }
        return data
      })
      const waiting = yield* Effect.forkChild(loading.read(key.name, { ...tagged, load }))
      yield* Deferred.await(read)
      // The server changes, and another cache expires what showed it, before the load lands.
      yield* Ref.set(database, "new")
      yield* other.expire(["catalog"])
      yield* Deferred.succeed(release, undefined)
      const answered = yield* Fiber.join(waiting)
      const later = yield* loading.read(key.name, { ...tagged, load })
      const elsewhere = yield* (yield* Caches.make).read(key.name, { ...tagged, load: Effect.succeed("unread") })
      expect([answered.data, later.data, elsewhere.data]).toEqual(["new", "new", "new"])
    }),
  ),
)

it.effect("a tag the reading cache itself expired while it opens the stored record keeps that record out", () =>
  withStorage(
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore
      const tagged = { ...opts, staleMillis: 60_000, tags: () => ["catalog"] }
      const first = yield* Caches.make
      yield* first.read(key.name, { ...tagged, load: Effect.succeed("old") })
      const paused = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      let armed = true
      // The reader's first look at the key's version waits, once, until the test lets it.
      const slow = KeyValueStore.KeyValueStore.of({
        ...kv,
        get: (name) =>
          Effect.gen(function* () {
            if (armed && name === "adeptus-v2:0::version:lesson") {
              armed = false
              yield* Deferred.succeed(paused, undefined)
              yield* Deferred.await(resume)
            }
            return yield* kv.get(name)
          }),
      })
      const reader = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, slow))
      const read = yield* Effect.forkChild(reader.read(key.name, { ...tagged, load: Effect.succeed("new") }))
      yield* Deferred.await(paused)
      yield* reader.expire(["catalog"])
      yield* Deferred.succeed(resume, undefined)
      const result = yield* Fiber.join(read)
      const later = yield* reader.read(key.name, { ...tagged, load: Effect.succeed("new") })
      expect([result.data, later.data]).toEqual(["new", "new"])
    }),
  ),
)
