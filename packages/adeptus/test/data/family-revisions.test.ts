import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, HashMap, Layer, Schema } from "effect"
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
  // Only the page writer waits. The other session completes a real commit
  // after the page has planned all of its graph changes.
  const publish = Effect.fnUntraced(function* (
    stage: string,
    query: string,
    data: string,
    change: Effect.Effect<void>,
  ) {
    const paused = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const writer = yield* session({
      ...backend,
      commit: (batch) =>
        stage === "committing" && HashMap.size(batch.writes)
          ? Effect.andThen(
              Deferred.succeed(paused, undefined),
              Effect.andThen(Deferred.await(release), backend.commit(batch)),
            )
          : backend.commit(batch),
    })
    const attempt = yield* writer.reserve(page.name, { queries: [query] })
    const submit = attempt.adopt(data, options)
    if (stage === "pending") {
      yield* change
      return yield* submit
    }
    if (stage === "stored") {
      const decision = yield* submit
      yield* change
      return decision
    }
    const fiber = yield* Effect.forkChild(submit)
    yield* Deferred.await(paused)
    yield* change
    yield* Deferred.succeed(release, undefined)
    return yield* Fiber.join(fiber)
  })
  return { open, publish }
})

// The first expiry retires the member. A later change to its former input
// should not affect work that began after the member stopped being current.
for (const writer of ["warm", "cold"]) {
  for (const target of ["catalog", "second", "unrelated"]) {
    for (const stage of ["pending", "committing", "stored"]) {
      it.effect(`${writer} writer expires ${target} after retirement with a ${stage} page`, () =>
        Effect.gen(function* () {
          const { open, publish } = yield* shared
          const a = yield* open
          const member = yield* items.keyOfEffect({ id: 1 })
          yield* a.adopt("source", "one", options)
          yield* a.adopt("second", "two", options)
          yield* a.adopt(member, "derived", { ...options, builtFrom: ["source", "second"], tags: ["catalog"] })
          const b = yield* open
          yield* b.expire(["source"])
          expect(yield* b.holds(member, Schema.String)).toBe(false)
          const next = writer === "warm" ? a : yield* open
          const accepted = (yield* publish(stage, "items", "fresh", Effect.asVoid(next.expire([target])))) === "Stored"
          const cold = yield* open
          expect([accepted, (yield* cold.read(page.name, read)).data]).toEqual([true, "fresh"])
        }),
      )
    }
  }
}

for (const name of ["items", "items:detail", "items:2026", "items:true"]) {
  for (const stage of ["pending", "committing", "stored"]) {
    it.effect(`remote member change reaches ${name} during ${stage}`, () =>
      Effect.gen(function* () {
        const { open, publish } = yield* shared
        const a = yield* open
        const b = yield* open
        const family = Query.define(name, {
          args: { id: Schema.Number },
          success: Schema.String,
          fetch: () => Effect.succeed("first"),
        })
        const member = yield* family.keyOfEffect({ id: 1 })
        yield* a.adopt(member, "v1", options)
        const change = Effect.map(b.adopt(member, "v2", options), (ok) => {
          expect(ok).toBe(true)
        })
        const decision = yield* publish(stage, name, "from v1", change)
        const cold = yield* open
        expect([decision, (yield* cold.read(page.name, read)).data]).toEqual([
          stage === "stored" ? "Stored" : "Rejected",
          "miss",
        ])
      }),
    )
  }
}

// Publication of a family member advances the same marker it observes.
for (const query of ["items", "other"]) {
  it.effect(`a member observing ${query} only commits when its input survives`, () =>
    Effect.gen(function* () {
      const { open } = yield* shared
      const a = yield* open
      const member = yield* items.keyOfEffect({ id: 1 })
      const pending = yield* a.reserve(member, { queries: [query] })
      const result = yield* pending.adopt("summary", options)
      const cold = yield* open
      expect([result, (yield* cold.read(member, read)).data]).toEqual(
        query === "items" ? ["Rejected", "miss"] : ["Stored", "summary"],
      )
    }),
  )
}

for (const [mode, layer] of [
  ["atomic", Cache.atomic(Cache.atomicMemory)],
  ["memory", Cache.memory],
  ["none", Cache.none],
  ["text", Cache.over(Cache.memoryStorage)],
] as const) {
  it.effect(`${mode}: a numeric argument and a family ending in the same number are independent`, () =>
    Effect.gen(function* () {
      const store = yield* Store.fromPorts
      const numeric = Query.define("products", {
        args: Schema.Number,
        success: Schema.String,
        fetch: () => Effect.succeed("product"),
      })
      const featured = Query.define("products:2026", {
        args: Schema.String,
        success: Schema.String,
        fetch: () => Effect.succeed("featured"),
      })
      const member = yield* numeric.keyOfEffect(2026)
      const item = yield* featured.keyOfEffect("sale:2026")
      expect(member).not.toBe(tagOf(featured.definition.name))
      yield* store.adopt(member, "product", options)
      yield* store.adopt(item, "featured", options)
      const observing = yield* store.reserve("list", { queries: [featured.definition.name] })
      yield* numeric.invalidate(2026)
      expect(yield* observing.check).toBe(true)
      const exact = yield* store.reserve("exact", { keys: [member] })
      yield* featured.invalidateAll
      expect(yield* exact.check).toBe(true)
      expect(yield* observing.check).toBe(false)
    }).pipe(Effect.provide(Store.ports(layer))),
  )

  it.effect(`${mode}: a rejected self-observation preserves the member and its family`, () =>
    Effect.gen(function* () {
      const store = yield* Store.fromPorts
      const key = yield* items.keyOfEffect({ id: 1 })
      yield* store.adopt(key, "original", { ...options, tags: [tagOf("items")] })
      const before = yield* store.version(key)
      const observer = yield* store.reserve(page.name, { queries: ["items"] })
      const cycle = yield* store.reserve(key, { queries: ["items"] })
      expect(yield* cycle.adopt("cycle", options)).toBe("Rejected")
      expect(yield* store.version(key)).toBe(before)
      expect(yield* observer.check).toBe(true)
      if (mode !== "none") expect((yield* store.read(key, read)).data).toBe("original")
    }).pipe(Effect.provide(Store.ports(layer))),
  )
}

it.effect("atomic: a publication closing an indirect family cycle leaves both inputs readable", () =>
  Effect.gen(function* () {
    const { open } = yield* shared
    const a = yield* open
    const key = yield* items.keyOfEffect({ id: 1 })
    yield* a.adopt(key, "original", options)
    const summary = yield* a.reserve(page.name, { queries: ["items"] })
    expect(yield* summary.adopt("summary", options)).toBe("Stored")
    const cycle = yield* (yield* open).reserve(key, { keys: [page.name] })
    expect(yield* cycle.adopt("cycle", options)).toBe("Rejected")
    const cold = yield* open
    expect((yield* cold.read(page.name, read)).data).toBe("summary")
    expect((yield* cold.read(key, read)).data).toBe("original")
  }),
)

it.effect("a cold writer retires the member revision exactly once across two inputs", () =>
  Effect.gen(function* () {
    const { open } = yield* shared
    const a = yield* open
    const key = yield* items.keyOfEffect({ id: 1 })
    yield* a.adopt(key, "derived", { ...options, builtFrom: ["price", "inventory"] })
    const before = yield* a.version(key)
    yield* (yield* open).expire(["price"])
    const retired = yield* a.version(key)
    expect(retired).not.toBe(before)
    const fresh = yield* a.reserve(page.name, { queries: ["items"] })
    yield* a.expire(["inventory"])
    expect(yield* a.version(key)).toBe(retired)
    expect(yield* fresh.adopt("fresh", options)).toBe("Stored")
    expect((yield* (yield* open).read(page.name, read)).data).toBe("fresh")
  }),
)
