import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, HashMap, Layer, Option, PubSub, Ref, Schema } from "effect"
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

// Hold only A, after its last check and before the indivisible operation.
const pair = Effect.gen(function* () {
  const storage = yield* memory
  const paused = yield* Deferred.make<Cache.AtomicBatch>()
  const resume = yield* Deferred.make<void>()
  const a = yield* session({
    ...storage,
    commit: (batch) =>
      HashMap.size(batch.writes)
        ? Effect.andThen(Deferred.succeed(paused, batch), Effect.andThen(Deferred.await(resume), storage.commit(batch)))
        : storage.commit(batch),
  })
  const b = yield* session(storage)
  return { a, b, storage, paused: Deferred.await(paused), resume: Deferred.succeed(resume, undefined) }
})

for (const operation of ["adopt", "revoke"]) {
  it.effect(`only one session consumes a revision when racing ${operation} against adopt`, () =>
    Effect.gen(function* () {
      const { a, b, paused, resume } = yield* pair
      const changes = yield* a.changes
      const left = yield* a.reserve(key.name)
      const right = yield* b.reserve(key.name)
      const first = yield* Effect.forkChild(
        operation === "adopt" ? Effect.map(left.adopt("A", options), (result) => result === "Stored") : left.revoke(),
      )
      yield* paused
      const second = yield* Effect.map(right.adopt("B", options), (result) => result === "Stored")
      yield* resume
      expect([yield* Fiber.join(first), second]).toEqual([false, true])
      expect(Option.isNone(a.peek(key.name))).toBe(true)
      expect(yield* PubSub.remaining(changes)).toBe(0)
    }),
  )

  it.effect(`a delayed payload cannot undo a later ${operation} or restore its bytes`, () =>
    Effect.gen(function* () {
      const { a, b, storage, paused, resume } = yield* pair
      const first = yield* Effect.forkChild(a.adopt(key.name, "A", options))
      const batch = yield* paused
      const right = yield* b.reserve(key.name)
      expect(right.version).toBe("")
      const accepted = yield* operation === "adopt"
        ? Effect.map(right.adopt("B", options), (result) => result === "Stored")
        : right.revoke()
      yield* resume
      expect(yield* Fiber.join(first)).toBe(false)
      expect(accepted).toBe(true)
      const raw = yield* Effect.forEach(HashMap.keys(batch.writes), storage.read)
      expect(raw.some((value) => value?.includes('"A"'))).toBe(false)
      const cold = yield* session(storage)
      expect((yield* cold.read(key.name, read)).data).toBe(operation === "adopt" ? "B" : "miss")
    }),
  )
}

it.effect("a rejected update never replays its transformation or retires projections", () =>
  Effect.gen(function* () {
    const { a, b, paused, resume, storage } = yield* pair
    yield* b.adopt(key.name, "base", options)
    yield* b.adopt("summary", "old", { ...options, builtFrom: [key.name] })
    yield* a.read(key.name, read)
    yield* a.read(Store.DataKey.make("summary"), read)
    const changes = yield* a.changes
    const expired = yield* a.expirations
    const seen: Array<string> = []
    const updating = yield* Effect.forkChild(
      a.update(key, (value) => {
        seen.push(value)
        return value + "!"
      }),
    )
    yield* paused
    yield* b.adopt(key.name, "new", options)
    yield* b.adopt("summary", "new summary", { ...options, builtFrom: [key.name] })
    yield* resume
    yield* Fiber.join(updating)
    expect(seen).toEqual(["base"])
    expect(yield* PubSub.remaining(changes)).toBe(0)
    expect(yield* PubSub.remaining(expired)).toBe(0)
    const cold = yield* session(storage)
    expect((yield* cold.read(Store.DataKey.make("summary"), read)).data).toBe("new summary")
    expect((yield* a.read(key.name, read)).data).toBe("new")
  }),
)

for (const target of ["tag", "input", "input tag"]) {
  it.effect(`a concurrent change to a projection's ${target} rejects the entire batch`, () =>
    Effect.gen(function* () {
      const { a, b, paused, resume } = yield* pair
      yield* b.adopt(key.name, "base", { ...options, tags: ["catalog"] })
      const first = yield* Effect.forkChild(
        a.adopt("summary", "old", { ...options, builtFrom: [key.name], tags: ["report"] }),
      )
      yield* paused
      if (target === "input") yield* b.adopt(key.name, "new", options)
      else yield* b.expire([target === "tag" ? "report" : "catalog"])
      yield* resume
      expect(yield* Fiber.join(first)).toBe(false)
      expect(yield* b.version("summary")).toBe("")
    }),
  )
}

it.effect("a storage failure rejects both local and durable publication", () =>
  Effect.gen(function* () {
    const storage = yield* memory
    const failure = new Cache.CacheStorageError({ operation: "set", key: Store.DataKey.make("lesson"), cause: "quota" })
    const broken = yield* session({ ...storage, commit: () => Effect.fail(failure) })
    const notices = yield* broken.changes
    expect(yield* broken.adopt(key.name, "A", options)).toBe(false)
    expect(Option.isNone(broken.peek(key.name))).toBe(true)
    expect(yield* PubSub.remaining(notices)).toBe(0)
    const cold = yield* session(storage)
    expect(yield* cold.version(key.name)).toBe("")
  }),
)

it.effect("an unreadable base is never treated as an absent revision", () =>
  Effect.gen(function* () {
    const storage = yield* memory
    const broken = yield* session({
      ...storage,
      read: (key) => Effect.fail(new Cache.CacheStorageError({ operation: "get", key, cause: "closed" })),
    })
    expect(yield* broken.adopt(key.name, "A", options)).toBe(false)
    expect(Option.isNone(broken.peek(key.name))).toBe(true)
  }),
)

it.effect("partitions and metadata have disjoint keys even for names with separators", () =>
  Effect.gen(function* () {
    const storage = yield* memory
    const a = yield* session(storage)
    const b = yield* session(storage)
    yield* a.rotate("u")
    yield* b.rotate("u:value:x")
    yield* a.adopt("x:value:z", "A", options)
    yield* b.adopt("z", "B", options)
    yield* a.adopt("lesson", "ok", options)
    const version = yield* a.version("lesson")
    yield* a.adopt("version:lesson", "bytes", options)
    expect(yield* a.version("lesson")).toBe(version)
    expect((yield* a.read(Store.DataKey.make("x:value:z"), read)).data).toBe("A")
    expect((yield* b.read(Store.DataKey.make("z"), read)).data).toBe("B")
  }),
)

it.effect("storage refusal serves the loaded answer once without replaying the loader", () =>
  Effect.gen(function* () {
    const storage = yield* memory
    const attempts: Array<string> = []
    const cache = yield* session({
      ...storage,
      commit: (batch) =>
        HashMap.size(batch.writes)
          ? Effect.fail(new Cache.CacheStorageError({ operation: "set", key: key.name, cause: "quota" }))
          : storage.commit(batch),
    })
    const result = yield* cache.read(key.name, {
      ...read,
      load: Effect.sync(() => {
        attempts.push("load")
        return "fresh"
      }),
    })
    expect(result.data).toBe("fresh")
    expect(attempts).toEqual(["load"])
    expect(Option.isNone(cache.peek(key.name))).toBe(true)
    expect(yield* cache.version(key.name)).toBe("")
  }),
)

for (const change of ["expire", "replace"]) {
  it.effect(`an old dependency edge cannot ${change} a newer independent projection`, () =>
    Effect.gen(function* () {
      const storage = yield* memory
      const a = yield* session(storage)
      const b = yield* session(storage)
      yield* a.adopt(key.name, "base", options)
      yield* a.adopt("summary", "old", { ...options, builtFrom: [key.name] })
      yield* b.adopt("summary", "independent", options)
      const revision = yield* b.version("summary")
      if (change === "expire") yield* a.expire([key.name])
      else yield* a.adopt(key.name, "new", options)
      expect(yield* b.version("summary")).toBe(revision)
      const cold = yield* session(storage)
      expect((yield* cold.read(Store.DataKey.make("summary"), read)).data).toBe("independent")
    }),
  )
}

it.effect("a read validates the entire snapshot even when the final storage read raced a writer", () =>
  Effect.gen(function* () {
    const storage = yield* memory
    const paused = yield* Deferred.make<void>()
    const resume = yield* Deferred.make<void>()
    const a = yield* session({
      ...storage,
      commit: (batch) =>
        HashMap.size(batch.writes) === 0
          ? Effect.andThen(
              Deferred.succeed(paused, undefined),
              Effect.andThen(Deferred.await(resume), storage.commit(batch)),
            )
          : storage.commit(batch),
    })
    const b = yield* session(storage)
    yield* a.adopt(key.name, "old", options)
    const reading = yield* Effect.forkChild(a.read(key.name, read))
    yield* Deferred.await(paused)
    yield* b.adopt(key.name, "new", options)
    yield* Deferred.succeed(resume, undefined)
    expect((yield* Fiber.join(reading)).data).toBe("new")
  }),
)

it.effect("expiration retries the storage batch without emitting a rejected transition", () =>
  Effect.gen(function* () {
    const { a, b, paused, resume, storage } = yield* pair
    yield* b.adopt(key.name, "base", options)
    yield* a.read(key.name, read)
    const events = yield* a.expirations
    const expiring = yield* Effect.forkChild(a.expire([key.name]))
    yield* paused
    expect(yield* PubSub.remaining(events)).toBe(0)
    expect(Option.isSome(a.peek(key.name))).toBe(true)
    yield* b.adopt(key.name, "new", options)
    yield* resume
    yield* Fiber.join(expiring)
    expect(yield* PubSub.remaining(events)).toBe(1)
    expect(Option.isNone(a.peek(key.name))).toBe(true)
    const cold = yield* session(storage)
    expect((yield* cold.read(key.name, read)).data).toBe("miss")
  }),
)

it.effect("a load that loses at commit reuses the winning value", () =>
  Effect.gen(function* () {
    const { a, b, paused, resume } = yield* pair
    const loading = yield* Effect.forkChild(a.read(key.name, read))
    yield* paused
    yield* b.adopt(key.name, "winner", options)
    yield* resume
    expect((yield* Fiber.join(loading)).data).toBe("winner")
  }),
)

// A cancellation request must be observable before the gate opens. A pending
// uninterruptible section can still finish after the test releases the gate.
const pause = Effect.gen(function* () {
  const entered = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  const wait = Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(release))
  return { wait, entered: Deferred.await(entered), release: Deferred.succeed(release, undefined) }
})

for (const operation of ["expire", "expiry graph traversal", "adopt", "validate"] as const) {
  it.effect(`cancelling ${operation} during preparation leaves the old revision and sends no event`, () =>
    Effect.gen(function* () {
      const db = yield* memory
      const gate = yield* pause
      const writer = yield* session(db)
      yield* writer.adopt(key.name, "base", options)
      const before = yield* writer.version(key.name)
      const cancelled = yield* Deferred.make<void>()
      const wait = gate.wait.pipe(Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined)))
      const a = yield* session({
        read: (k) =>
          operation === "validate" || (operation === "expiry graph traversal" && !k.includes(":graph:"))
            ? db.read(k)
            : Effect.andThen(wait, db.read(k)),
        commit: (batch) => (operation === "validate" ? Effect.andThen(wait, db.commit(batch)) : db.commit(batch)),
      })
      const changes = yield* a.changes
      const expirations = yield* a.expirations
      const job =
        operation === "expire" || operation === "expiry graph traversal"
          ? Effect.asVoid(a.expire([key.name]))
          : operation === "adopt"
            ? Effect.asVoid(a.adopt(key.name, "A", options))
            : Effect.asVoid(a.read(key.name, read))
      const fiber = yield* Effect.forkChild(job)
      yield* gate.entered
      const stopping = yield* Effect.forkChild(Fiber.interrupt(fiber), { startImmediately: true })
      yield* gate.release
      yield* Fiber.join(stopping)
      expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true)
      expect(yield* writer.version(key.name)).toBe(before)
      expect(yield* PubSub.remaining(changes)).toBe(0)
      expect(yield* PubSub.remaining(expirations)).toBe(0)
      expect(yield* Deferred.isDone(cancelled)).toBe(true)
      expect(yield* a.adopt(key.name, "next", options)).toBe(true)
    }),
  )
}

for (const operation of ["adopt", "expire"]) {
  it.effect(`interruption during acknowledgement of ${operation} finishes local publication once`, () =>
    Effect.gen(function* () {
      const db = yield* memory
      const gate = yield* pause
      const a = yield* session({ ...db, commit: (batch) => Effect.tap(db.commit(batch), () => gate.wait) })
      const notices = yield* a.changes
      const expirations = yield* a.expirations
      const writer = yield* Effect.forkChild(
        operation === "adopt" ? Effect.asVoid(a.adopt(key.name, "A", options)) : Effect.asVoid(a.expire([key.name])),
      )
      yield* gate.entered
      const stopping = yield* Effect.forkChild(Fiber.interrupt(writer), { startImmediately: true })
      expect(yield* PubSub.remaining(notices)).toBe(0)
      expect(yield* PubSub.remaining(expirations)).toBe(0)
      yield* gate.release
      yield* Fiber.join(stopping)
      expect(Exit.hasInterrupts(yield* Fiber.await(writer))).toBe(true)
      expect(Option.isSome(a.peek(key.name))).toBe(operation === "adopt")
      expect(yield* PubSub.remaining(notices)).toBe(operation === "adopt" ? 1 : 0)
      expect(yield* PubSub.remaining(expirations)).toBe(operation === "expire" ? 1 : 0)
      expect(yield* a.version(key.name)).not.toBe("")
    }),
  )
}

it.effect("rotation during expiry preparation abandons the old batch", () =>
  Effect.gen(function* () {
    const db = yield* memory
    const gate = yield* pause
    const a = yield* session({ ...db, read: (k) => Effect.andThen(gate.wait, db.read(k)) })
    const b = yield* session(db)
    yield* b.adopt(key.name, "base", options)
    const before = yield* b.version(key.name)
    const expiring = yield* Effect.forkChild(a.expire([key.name]))
    yield* gate.entered
    yield* a.rotate("next")
    yield* gate.release
    expect(yield* Fiber.join(expiring)).toEqual([])
    expect(yield* b.version(key.name)).toBe(before)
    expect(yield* a.version(key.name)).toBe("")
  }),
)

it.effect("a submitted write stays in its original partition and cannot notify a new session", () =>
  Effect.gen(function* () {
    const { a, b, paused, resume } = yield* pair
    const changes = yield* a.changes
    const first = yield* Effect.forkChild(a.adopt(key.name, "previous", options))
    yield* paused
    yield* a.rotate("next")
    yield* resume
    yield* Fiber.join(first)
    expect(yield* PubSub.remaining(changes)).toBe(0)
    expect(Option.isNone(a.peek(key.name))).toBe(true)
    expect(yield* a.version(key.name)).toBe("")
    expect((yield* b.read(key.name, read)).data).toBe("previous")
  }),
)

for (const depth of [0, 1, 4, 10]) {
  it.effect(`a warm read validates ${depth} links in one batch with one read per distinct key`, () =>
    Effect.gen(function* () {
      const db = yield* memory
      const gets = yield* Ref.make(0)
      const checks = yield* Ref.make<ReadonlyArray<number>>([])
      const a = yield* session({
        read: (k) =>
          Effect.andThen(
            Ref.update(gets, (n) => n + 1),
            db.read(k),
          ),
        commit: (batch) =>
          Effect.andThen(
            Ref.update(checks, (sizes) => [...sizes, HashMap.size(batch.checks)]),
            db.commit(batch),
          ),
      })
      for (let i = 0; i <= depth; i++)
        yield* a.adopt(String(i), String(i), { ...options, builtFrom: i ? [String(i - 1)] : [] })
      yield* Ref.set(gets, 0)
      yield* Ref.set(checks, [])
      expect((yield* a.read(Store.DataKey.make(String(depth)), read)).data).toBe(String(depth))
      expect(yield* Ref.get(gets)).toBe(2 + depth * 3)
      expect(yield* Ref.get(checks)).toEqual([2 + depth * 3])
    }),
  )
}

it.effect("independent members advance the family without consuming each other's revision", () =>
  Effect.gen(function* () {
    const { a, b, paused, resume, storage } = yield* pair
    const first = yield* Effect.forkChild(a.adopt('query:items:{"id":1}', "A", options))
    yield* paused
    const second = yield* b.adopt('query:items:{"id":2}', "B", options)
    const pending = yield* b.reserve("page", { queries: ["items"] })
    yield* resume
    expect([yield* Fiber.join(first), second]).toEqual([true, true])
    expect(yield* pending.check).toBe(false)
    const cold = yield* session(storage)
    expect((yield* cold.read(Store.DataKey.make('query:items:{"id":1}'), read)).data).toBe("A")
    expect((yield* cold.read(Store.DataKey.make('query:items:{"id":2}'), read)).data).toBe("B")
  }),
)

for (const operation of ["adopt", "revoke"]) {
  it.effect(`a member expiry between validation and atomic ${operation} rejects the whole batch`, () =>
    Effect.gen(function* () {
      const { a, b, paused, resume } = yield* pair
      const pending = yield* a.reserve("page", { queries: ["items"] })
      const first = yield* Effect.forkChild(
        operation === "adopt"
          ? Effect.map(pending.adopt("old", options), (decision) => decision === "Stored")
          : pending.revoke(),
      )
      yield* paused
      yield* b.expire(['query:items:{"id":1}'])
      yield* resume
      expect(yield* Fiber.join(first)).toBe(false)
      expect(yield* b.version("page")).toBe("")
      expect(Option.isNone(a.peek("page"))).toBe(true)
    }),
  )
}

it.effect("racing registrations keep both family paths to the same source", () =>
  Effect.gen(function* () {
    const { a, b, paused, resume, storage } = yield* pair
    yield* b.adopt("source", "v1", options)
    const derived = { ...options, builtFrom: ["source"], tags: ["catalog"] }
    const first = yield* Effect.forkChild(a.adopt("query:left:1", "L", derived))
    yield* paused
    const second = yield* b.adopt("query:right:1", "R", derived)
    yield* resume
    expect([yield* Fiber.join(first), second]).toEqual([true, true])
    const observer = yield* session(storage)
    const left = yield* observer.reserve("page-l", { queries: ["left"] })
    const right = yield* observer.reserve("page-r", { queries: ["right"] })
    yield* (yield* session(storage)).expire(["source"])
    expect([yield* left.check, yield* right.check]).toEqual([false, false])
  }),
)

it.effect("a cold expiry includes an edge registered just before its commit", () =>
  Effect.gen(function* () {
    const { a, b, paused, resume } = yield* pair
    yield* b.adopt("source", "v1", options)
    const expiring = yield* Effect.forkChild(a.mutations.expire(["source"]))
    yield* paused
    expect(yield* b.adopt("query:items:1", "v1", { ...options, builtFrom: ["source"] })).toBe(true)
    const pending = yield* b.reserve("page", { queries: ["items"] })
    yield* resume
    expect(Option.isSome(yield* Fiber.join(expiring))).toBe(true)
    expect(yield* pending.check).toBe(false)
  }),
)

it.effect("malformed membership evidence fails a checked expiry before any writes", () =>
  Effect.gen(function* () {
    const storage = yield* memory
    const b = yield* session(storage)
    yield* b.adopt("source", "v1", options)
    const a = yield* session({
      ...storage,
      read: (name) => (name.endsWith(":graph:v:source") ? Effect.succeed("broken") : storage.read(name)),
    })
    const error = yield* Effect.flip(a.mutations.expire(["source"]))
    expect(error).toBeInstanceOf(Cache.CacheStorageError)
    expect((yield* (yield* session(storage)).read(Store.DataKey.make("source"), read)).data).toBe("v1")
  }),
)

it.effect("concurrent member refreshes preserve unchanged edges without fighting over the whole family", () =>
  Effect.gen(function* () {
    const db = yield* memory
    const seed = yield* session(db)
    const members = Array.from({ length: 12 }, (_, id) => "query:items:" + id)
    const derived = { ...options, tags: ["catalog"], builtFrom: ["source"] }
    expect(yield* seed.adopt("source", "original", options)).toBe(true)
    for (const name of members) expect(yield* seed.adopt(name, "before", derived)).toBe(true)

    // Every session prepares against the same graph before any of them commits.
    const ready = yield* Deferred.make<void>()
    const attempts = yield* Ref.make(0)
    const backend: Backend = {
      ...db,
      commit: (batch) =>
        Effect.gen(function* () {
          if (HashMap.size(batch.writes)) {
            const n = yield* Ref.updateAndGet(attempts, (n) => n + 1)
            if (n === members.length) yield* Deferred.succeed(ready, undefined)
            yield* Deferred.await(ready)
          }
          return yield* db.commit(batch)
        }),
    }
    const results = yield* Effect.forEach(
      members,
      (name) => Effect.flatMap(session(backend), (store) => store.adopt(name, "after", derived)),
      { concurrency: "unbounded" },
    )
    expect(results.every(Boolean)).toBe(true)
    expect(yield* Ref.get(attempts)).toBe(members.length)
    const cold = yield* session(db)
    for (const name of members) expect((yield* cold.read(Store.DataKey.make(name), read)).data).toBe("after")
    yield* (yield* session(db)).expire(["catalog"])
    for (const name of members) expect(yield* cold.holds(name, Schema.String)).toBe(false)
  }),
)

it.effect("retiring a family releases its old graph rows after repeated input changes", () =>
  Effect.gen(function* () {
    const db = yield* memory
    const live = yield* Ref.make(new Set<string>())
    const tracing: Backend = {
      ...db,
      commit: (batch) =>
        Effect.tap(db.commit(batch), (ok) =>
          Ref.update(live, (rows) => {
            const next = new Set(rows)
            if (ok)
              for (const [key, value] of batch.writes) {
                if (!key.includes(":graph:")) continue
                if (value === undefined) next.delete(key)
                else next.add(key)
              }
            return next
          }),
        ),
    }
    const writer = yield* session(tracing)
    for (let id = 0; id < 40; id++) {
      expect(
        yield* writer.adopt("query:items:1", "data", {
          ...options,
          tags: ["tag-" + id],
          builtFrom: ["source-" + id],
        }),
      ).toBe(true)
      // Member, family expiry, current tag and current input.
      expect((yield* Ref.get(live)).size).toBe(4)
    }
    yield* (yield* session(tracing)).expire(["query-family:items"])
    expect(yield* Ref.get(live)).toEqual(new Set())
  }),
)

it.effect("a failed graph commit leaves the old edges intact and consumes the attempt", () =>
  Effect.gen(function* () {
    const db = yield* memory
    const writer = yield* session(db)
    const member = "query:items:1"
    expect(yield* writer.adopt(member, "before", { ...options, tags: ["old"] })).toBe(true)
    const failure = new Cache.CacheStorageError({ operation: "set", key: Store.DataKey.make(member), cause: "quota" })
    const broken = yield* session({
      ...db,
      commit: (batch) => (HashMap.size(batch.writes) ? Effect.fail(failure) : db.commit(batch)),
    })
    const attempt = yield* broken.reserve(member, { tags: ["new"] })
    expect(yield* Effect.flip(attempt.adopt("after", options))).toBe(failure)
    expect(yield* attempt.revoke()).toBe(false)
    const reader = yield* session(db)
    const page = yield* reader.reserve("page", { queries: ["items"] })
    yield* writer.expire(["new"])
    expect(yield* page.check).toBe(true)
    expect((yield* reader.read(Store.DataKey.make(member), read)).data).toBe("before")
    yield* writer.expire(["old"])
    expect(yield* page.check).toBe(false)
  }),
)
