import { Deferred, Effect, Exit, Fiber, Layer, PubSub, Schema, SchemaGetter, Scope, Stream, Option } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Query, Route, Router, Session } from "../src"
import { Navigation, Store } from "../src/advanced"

const run = <A>(task: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence>) =>
  Effect.runPromise(Effect.scoped(task).pipe(Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory)))

const timing = { staleMillis: 60_000, force: false }
const shared = Store.key("counter", Schema.Number)

// Stops the next version read, after the network has supplied a result and before
// memory has been updated. Existing read-vs-write tests stop the network itself.
const gatedStore = Effect.gen(function*() {
  const backing = yield* KeyValueStore.KeyValueStore
  const inside = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  let armed = false
  const kv = KeyValueStore.KeyValueStore.of({ ...backing,
    get: (name) => backing.get(name).pipe(Effect.tap(() => {
      if (!armed || name !== "effect-router:version:counter") return Effect.void
      armed = false
      return Effect.andThen(Deferred.succeed(inside, undefined), Deferred.await(release))
    })),
  })
  const store = yield* Store.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, kv))
  return { store, inside, release, arm: () => { armed = true } }
})

it("a set concurrent with a network commit wins after its version write", () => run(Effect.gen(function*() {
  const { store, inside, release, arm } = yield* gatedStore
  arm()
  const old = yield* Effect.forkChild(store.read(shared.name, { ...timing, schema: Schema.Number, force: true, load: Effect.succeed(1) }))
  yield* Deferred.await(inside)
  const edit = yield* Effect.forkChild(store.set(shared, 2), { startImmediately: true })
  yield* Deferred.succeed(release, undefined)
  yield* Fiber.join(old)
  yield* Fiber.join(edit)
  expect(Option.getOrNull(store.peek(shared.name))?.data).toBe(2)
})))

it.each(["set", "update", "keep", "expire"] as const)("%s settles memory, disk and watchers when interrupted during a version write", (operation) => run(Effect.gen(function*() {
  const backing = yield* KeyValueStore.KeyValueStore
  const wroteVersion = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  let armed = false
  const kv = KeyValueStore.KeyValueStore.of({ ...backing,
    set: (name, value) => Effect.andThen(backing.set(name, value), Effect.suspend(() => {
      if (!armed || name !== "effect-router:version:counter") return Effect.void
      armed = false
      return Effect.andThen(Deferred.succeed(wroteVersion, undefined), Deferred.await(release))
    })),
  })
  const store = yield* Store.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, kv))
  yield* store.read(shared.name, { ...timing, schema: Schema.Number, load: Effect.succeed(1) })
  const patch = operation === "keep" ? yield* store.patch(shared, (n) => Number(n) + 1) : Option.none<Store.PatchId>()
  const changes = yield* (operation === "expire" ? store.expirations : store.changes)
  const before = yield* store.version(shared.name)
  const operations = {
    set: store.set(shared, 2), update: store.update(shared, (n) => n + 1),
    keep: Option.match(patch, { onNone: () => Effect.void, onSome: (id) => store.keep(shared.name, id) }), expire: Effect.asVoid(store.expire([shared.name])),
  }
  armed = true
  const writer = yield* Effect.forkChild(operations[operation])
  yield* Deferred.await(wroteVersion)
  const stopping = yield* Effect.forkChild(Fiber.interrupt(writer), { startImmediately: true })
  yield* Deferred.succeed(release, undefined)
  yield* Fiber.join(stopping)
  expect(Exit.isFailure(yield* Fiber.await(writer))).toBe(true)
  expect(yield* PubSub.take(changes)).toBe(shared.name)
  expect(yield* store.version(shared.name)).not.toBe(before)
  expect(Option.getOrNull(store.peek(shared.name))?.data).toBe(operation === "expire" ? undefined : 2)
  const cold = yield* Store.make
  const read = yield* cold.read(shared.name, { ...timing, schema: Schema.Number, load: Effect.succeed(3) })
  expect(read).toMatchObject(operation === "expire" ? { data: 3, source: "network" } : { data: 2, source: "stored" })
})))

it("interrupting a codec or a waiter releases the key before any commit", () => run(Effect.gen(function*() {
  const store = yield* Store.make
  const encoding = yield* Deferred.make<void>()
  const schema = Schema.Number.pipe(Schema.decodeTo(Schema.Number, {
    decode: SchemaGetter.transform((n) => n),
    encode: SchemaGetter.transformEffect((n) => n === 2 ? Effect.andThen(Deferred.succeed(encoding, undefined), Effect.never) : Effect.succeed(n)),
  }))
  const shared = Store.key("counter", schema)
  yield* store.read(shared.name, { ...timing, schema, load: Effect.succeed(1) })
  const original = yield* store.version(shared.name)
  const writer = yield* Effect.forkChild(store.set(shared, 2))
  yield* Deferred.await(encoding)
  const waiter = yield* Effect.forkChild(store.set(shared, 3), { startImmediately: true })
  yield* Fiber.interrupt(waiter)
  yield* Fiber.interrupt(writer)
  expect(yield* store.version(shared.name)).toBe(original)
  expect(Option.getOrNull(store.peek(shared.name))?.data).toBe(1)
  yield* store.set(shared, 4)
  expect(Option.getOrNull(store.peek(shared.name))?.data).toBe(4)
})))

it("two patch confirmations that overlap at persistence both count", () => run(Effect.gen(function*() {
  const { store, inside, release, arm } = yield* gatedStore
  yield* store.set(shared, 0)
  const one = Option.getOrThrow(yield* store.patch(shared, (value) => Number(value) + 1))
  const two = Option.getOrThrow(yield* store.patch(shared, (value) => Number(value) + 1))
  arm()
  const first = yield* Effect.forkChild(store.keep(shared.name, one))
  yield* Deferred.await(inside)
  const second = yield* Effect.forkChild(store.keep(shared.name, two), { startImmediately: true })
  yield* Deferred.succeed(release, undefined)
  yield* Fiber.join(first)
  yield* Fiber.join(second)
  expect(Option.getOrNull(store.peek(shared.name))?.data).toBe(2)
})))

it("settles noncommuting patches in issue order even when the later one finishes first", () => run(Effect.gen(function*() {
  const store = yield* Store.make
  yield* store.set(shared, 1)
  const plus = Option.getOrThrow(yield* store.patch(shared, (v) => Number(v) + 1))
  const times = Option.getOrThrow(yield* store.patch(shared, (v) => Number(v) * 10))
  yield* store.keep(shared.name, times)
  expect(Option.getOrNull(store.peek(shared.name))?.data).toBe(20)
  yield* store.unpatch(shared.name, plus)
  expect(Option.getOrNull(store.peek(shared.name))?.data).toBe(10)
})))

it("concurrent readers with different schemas receive values of their own type", () => run(Effect.gen(function*() {
  const store = yield* Store.make
  const entered = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  const n = yield* Effect.forkChild(store.read("shared", { ...timing, schema: Schema.Number,
    load: Effect.as(Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(release)), 12),
  }))
  yield* Deferred.await(entered)
  const s = yield* Effect.forkChild(store.read("shared", { ...timing, schema: Schema.String, load: Effect.succeed("twelve") }), { startImmediately: true })
  yield* Deferred.succeed(release, undefined)
  expect((yield* Fiber.join(n)).data).toBe(12)
  expect((yield* Fiber.join(s)).data).toBe("twelve")
})))

it.each(["item", "catalog"])("a cold store expiring %s invalidates the durable entry", (name) => run(Effect.gen(function*() {
  const writer = yield* Store.make
  const cold = yield* Store.make
  const opts = { ...timing, schema: Schema.String, tags: () => ["catalog"] }
  yield* writer.read("item", { ...opts, load: Effect.succeed("old") })
  const stamp = Option.getOrThrow(writer.snapshot("item", "old"))
  yield* cold.expire([name])
  expect(yield* cold.seed("item", "old", stamp.version, stamp, ["catalog"])).toBe(false)
  const next = yield* cold.read("item", { ...opts, load: Effect.succeed("new") })
  expect(next).toMatchObject({ data: "new", source: "network" })
})))

it("the adopted route entry can be expired by query name before a network read", () => run(Effect.provide(Effect.gen(function*() {
  class Feed extends Query.Service<Feed>()("audit/Feed", { success: Schema.String }) {}
  const route = Route.define({ id: "feed", load: () => Route.query(Feed, {}) })
  const service = yield* Store.make
  let calls = 0
  const program = Effect.gen(function*() {
    const key = Feed.keyOf({})!
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: route }]), hydrate: { identity: "", entries: [
      { key, query: Feed.definition.name, lifetime: { freshFor: 60_000, usableFor: null }, result: { _tag: "Success", value: "initial" } },
    ] } })
    yield* router.firstScreen
    expect(calls).toBe(0)
    yield* Feed.invalidate()
    expect(yield* Feed.get({})).toBe("fresh")
    expect(calls).toBeGreaterThan(0)
  })
  yield* program.pipe(Effect.provide(Navigation.layerMemory("https://app.test/")), Effect.provide(Feed.toLayer(() => Effect.sync(() => { calls++; return "fresh" }))), Effect.provideService(Store.Store, service))
}), Session.anonymous)))

// A decision (NOTES.md, frescura por HTTP): no-cache is drawn while it is validated.
it("a history snapshot of a no-cache answer is drawn at once in a new document, and validated behind it", () => run(Effect.provide(Effect.gen(function*() {
  let reload = false
  const entered = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  class V extends Query.Service<V>()("audit/NoCacheV", { success: Schema.String }) {
    static readonly layer = this.toLayer((_, { respond }) => Effect.gen(function*() {
      respond(new Headers({ "cache-control": "no-cache" }))
      if (!reload) return "old" as string
      yield* Deferred.succeed(entered, undefined)
      yield* Deferred.await(release)
      return "new"
    }))
  }
  const route = Route.define({ id: "v", persist: true, load: () => Route.query(V, {}) })
  const open = Effect.fnUntraced(function*(state?: unknown) {
    const memory = yield* Navigation.makeMemory("https://app.test/v", { state, activation: "reload" })
    const store = yield* Store.make
    const router = yield* Router.make({ routes: Route.tree([{ path: "/v", route: route }]) }).pipe(Effect.provideService(Navigation.Navigation, memory.backend), Effect.provideService(Store.Store, store), Effect.provide(yield* Layer.build(V.layer)))
    return { memory, router }
  })
  const first = yield* open()
  yield* first.router.firstScreen
  reload = true
  const second = yield* open(first.memory.state())
  yield* Deferred.await(entered)
  expect(second.router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "old" })
  yield* Deferred.succeed(release, undefined)
  yield* Stream.runHead(Stream.filter(second.router.changes, ({ screen }) => screen._tag === "Ready" && screen.data === "new"))
}), Session.anonymous)))

it.each(["no-store"])("a revalidation that says %s removes the previous history snapshot", (directive) => run(Effect.provide(Effect.gen(function*() {
  const release = yield* Deferred.make<void>()
  class V extends Query.Service<V>()("audit/PrivateV", { success: Schema.String }) {
    static readonly layer = this.toLayer((_, { respond }) => Effect.gen(function*() {
      yield* Deferred.await(release)
      respond(new Headers({ "cache-control": directive }))
      return "private" as string
    }))
  }
  const route = Route.define({ id: "v", persist: true, load: () => Route.query(V, {}) })
  const memory = yield* Navigation.makeMemory("https://app.test/v", { activation: "reload", state: {
    "effect-router": { data: { href: "/v", key: V.keyOf({})!, value: "public", version: "", usableUntil: 10000 } },
  } })
  const store = yield* Store.make
  const router = yield* Router.make({ routes: Route.tree([{ path: "/v", route: route }]) }).pipe(Effect.provideService(Navigation.Navigation, memory.backend), Effect.provideService(Store.Store, store), Effect.provide(yield* Layer.build(V.layer)))
  expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "public" })
  yield* Deferred.succeed(release, undefined)
  yield* Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" && screen.data === "private"))
  expect(memory.state()).not.toHaveProperty(["effect-router", "data"])
}).pipe(Effect.provide(TestClock.layer())), Session.anonymous)))

it.each(["data", "resource"] as const)("an async %s encoder cannot stamp old history data with the new version", (part) => run(Effect.provide(Effect.gen(function*() {
  const encoding = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>()
  const release = yield* Deferred.make<void>()
  // The first encoding writes the durable record. The second writes browser history.
  let oldEncodes = 0
  const schema = Schema.String.pipe(Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((s) => s),
    encode: SchemaGetter.transformEffect((s) => s === "old" && ++oldEncodes === 2
      ? Effect.gen(function*() {
        yield* Deferred.succeed(encoding, yield* Effect.fiber)
        yield* Deferred.await(release)
        return s
      })
      : Effect.succeed(s)),
  }))
  class Doc extends Query.Service<Doc>()(`audit/EncodedDoc/${part}`, { success: part === "data" ? schema : Schema.String, staleTime: "1 minute" }) {
    static readonly layer = this.toLayer(() => Effect.succeed(part === "data" ? "old" : "document"))
  }
  class Details extends Query.Service<Details>()(`audit/EncodedDetails/${part}`, { success: part === "resource" ? schema : Schema.String, staleTime: "1 minute" }) {
    static readonly layer = this.toLayer(() => Effect.succeed("old"))
  }
  const route = Route.define({ id: "v", persist: true,
    load: () => Route.query(Doc, {}),
    resources: () => ({ details: Route.query(Details, {}) }),
  })
  const key = part === "data" ? Doc.keyOf({})! : Details.keyOf({})!
  const store = yield* Store.make
  const memory = yield* Navigation.makeMemory("https://app.test/v")
  yield* Router.make({ routes: Route.tree([{ path: "/v", route: route }]) }).pipe(Effect.provideService(Navigation.Navigation, memory.backend), Effect.provideService(Store.Store, store),
    Effect.provide(yield* Layer.build(Layer.mergeAll(Doc.layer, Details.layer))))
  const writer = yield* Deferred.await(encoding)
  yield* store.set(Store.key(key, schema), "new")
  yield* store.touch([key])
  const latest = yield* store.version(key)
  yield* Deferred.succeed(release, undefined)
  yield* Fiber.join(writer)
  const obsolete = { value: "old", version: latest }
  expect(memory.state() ?? {}).not.toMatchObject({ "effect-router": part === "data" ? { data: obsolete } : { resources: { details: obsolete } } })
  expect(Option.getOrNull(store.peek(key))?.data).toBe("new")
}), Session.anonymous)))

it.each([{}, { usableUntil: 1 }])("legacy and expired HTTP resource snapshots wait for validation (%j)", (stamp) => run(Effect.provide(Effect.gen(function*() {
  class Details extends Query.Service<Details>()("audit/Details", { success: Schema.String, freshness: "http" }) {}
  class Doc extends Query.Service<Doc>()("audit/LegacyDoc", { success: Schema.String, staleTime: "1 minute" }) {
    static readonly layer = this.toLayer(() => Effect.succeed("document"))
  }
  const route = Route.define({ id: "doc", persist: true, load: () => Route.query(Doc, {}),
    resources: () => ({ details: Route.query(Details, {}) }),
  })
  yield* TestClock.adjust("10 millis")
  const started = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  const store = yield* Store.make
  const memory = yield* Navigation.makeMemory("https://app.test/v", { activation: "reload", state: {
    "effect-router": { data: { key: Doc.keyOf({})!, href: "/v", value: "document", version: "" },
      resources: { details: { value: "obsolete", version: "", ...stamp } } },
  } })
  const router = yield* Router.make({ routes: Route.tree([{ path: "/v", route: route }]) }).pipe(
    Effect.provideService(Navigation.Navigation, memory.backend), Effect.provideService(Store.Store, store),
    Effect.provide(yield* Layer.build(Layer.mergeAll(Doc.layer, Details.toLayer(() => Effect.as(Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(release)), "fresh"))))),
  )
  yield* Deferred.await(started)
  expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", resources: { details: { _tag: "Loading" } } })
  yield* Deferred.succeed(release, undefined)
}).pipe(Effect.provide(TestClock.layer())), Session.anonymous)))

it("collects idle entries and preserves visible and pending keys", () => run(Effect.gen(function*() {
  const store = yield* Store.make
  yield* store.retainWhile((key) => key === "visible")
  for (const key of ["idle", "visible", "pending"]) yield* store.set(Store.key(key, Schema.Number), 1)
  yield* store.patch(Store.key("pending", Schema.Number), (n) => Number(n) + 1)
  yield* TestClock.adjust("10 minutes")
  expect(store.knows("idle")).toBe(false)
  expect(Option.getOrNull(store.peek("visible"))?.data).toBe(1)
  expect(Option.getOrNull(store.peek("pending"))?.data).toBe(2)
}).pipe(Effect.provide(TestClock.layer()))))
