import {
  Boolean as Bool,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  PubSub,
  Schema,
  SchemaGetter,
  Scope,
  Stream,
  Option,
} from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { memoryCache } from "../support/defaults"
import { headless } from "../support/headless"

const persisted = <A>(
  task: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence>,
) => task.pipe(Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory))

const timing = { staleMillis: 60_000, force: false }
const shared = Store.key("counter", Schema.Number)
const caches = [
  { name: "none", layer: Store.none },
  { name: "memory", layer: memoryCache },
]

it.effect.each(caches)(
  "a reader follows a replacement that finished before the original producer's finalizer ($name)",
  ({ layer }) =>
    Effect.gen(function* () {
      const store = yield* Store.fromPorts
      const started = yield* Deferred.make<void>()
      const finalizing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const load = Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
        Effect.onInterrupt(() => Effect.andThen(Deferred.succeed(finalizing, undefined), Deferred.await(release))),
      )
      const first = yield* Effect.forkChild(store.read(shared.name, { ...timing, load }))
      yield* Deferred.await(started)
      yield* store.invalidate(shared.name)
      const replacement = yield* Effect.forkChild(
        store.read(shared.name, { ...timing, force: true, load: Effect.succeed(2) }),
      )
      yield* Deferred.await(finalizing)
      const second = yield* Fiber.await(replacement)
      yield* Deferred.succeed(release, undefined)
      expect(second).toMatchObject({ _tag: "Success", value: { data: 2 } })
      expect(yield* Fiber.await(first)).toMatchObject({ _tag: "Success", value: { data: 2 } })
    }).pipe(Effect.provide(layer)),
)

it.effect.each(caches)("a defect registering the producer releases its key before the next read ($name)", ({ layer }) =>
  Effect.gen(function* () {
    const store = yield* Store.fromPorts
    const loads = store.ports.loads.current()
    const started = yield* Deferred.make<void>()
    const failed = yield* Effect.exit(
      store.read(shared.name, {
        ...timing,
        load: Deferred.succeed(started, undefined),
        onLoad: () => {
          throw new Error("registration failed")
        },
      }),
    )
    expect(Exit.hasDies(failed)).toBe(true)
    expect(yield* Deferred.isDone(started)).toBe(false)
    expect(loads.loading(shared.name)).toBe(false)
    expect(loads.size()).toBe(0)
    expect((yield* store.read(shared.name, { ...timing, load: Effect.succeed(2) })).data).toBe(2)
  }).pipe(Effect.provide(layer)),
)

// Pause the version read at either boundary of a network request. The startup
// read happens before the loader runs, the landing read under the key lock.
const gatedStore = Effect.gen(function* () {
  const backing = yield* KeyValueStore.KeyValueStore
  const inside = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  let armed = false
  const kv = KeyValueStore.KeyValueStore.of({
    ...backing,
    get: (name) =>
      backing.get(name).pipe(
        Effect.tap(() => {
          if (!armed || name !== "adeptus-v2:0::version:counter") return Effect.void
          armed = false
          return Effect.andThen(Deferred.succeed(inside, undefined), Deferred.await(release))
        }),
      ),
  })
  const store = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, kv))
  return {
    store,
    inside,
    release,
    arm: () => {
      armed = true
    },
  }
})

it.effect.each(["start", "landing"])("a local set wins while a load checks its version at %s", (phase) =>
  persisted(
    Effect.gen(function* () {
      const { store, inside, release, arm } = yield* gatedStore
      if (phase === "start") arm()
      const load = Effect.sync(() => {
        if (phase === "landing") arm()
        return 1
      })
      const old = yield* Effect.forkChild(
        store.read(shared.name, { ...timing, schema: Schema.Number, force: true, load }),
      )
      yield* Deferred.await(inside)
      const edit = yield* Effect.forkChild(store.set(shared, 2), { startImmediately: true })
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(old)
      yield* Fiber.join(edit)
      expect(Option.getOrNull(store.peek(shared.name))?.data).toBe(2)
    }),
  ),
)

it.effect.each(["set", "update", "expire"] as const)(
  "%s settles memory, disk and watchers when interrupted during a version write",
  (operation) =>
    persisted(
      Effect.gen(function* () {
        const backing = yield* KeyValueStore.KeyValueStore
        const wroteVersion = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        let armed = false
        const kv = KeyValueStore.KeyValueStore.of({
          ...backing,
          set: (name, value) =>
            Effect.andThen(
              backing.set(name, value),
              Effect.suspend(() => {
                if (!armed || name !== "adeptus-v2:0::version:counter") return Effect.void
                armed = false
                return Effect.andThen(Deferred.succeed(wroteVersion, undefined), Deferred.await(release))
              }),
            ),
        })
        const store = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, kv))
        yield* store.read(shared.name, { ...timing, schema: Schema.Number, load: Effect.succeed(1) })
        const next = yield* Bool.match(operation === "expire", {
          onTrue: () =>
            Effect.map(store.expirations, (batches) => Effect.map(PubSub.take(batches), (batch) => batch.keys[0])),
          onFalse: () => Effect.map(store.changes, PubSub.take),
        })
        const before = yield* store.version(shared.name)
        const operations = {
          set: store.set(shared, 2),
          update: store.update(shared, (n) => n + 1),
          expire: Effect.asVoid(store.expire([shared.name])),
        }
        armed = true
        const writer = yield* Effect.forkChild(operations[operation])
        yield* Deferred.await(wroteVersion)
        const stopping = yield* Effect.forkChild(Fiber.interrupt(writer), { startImmediately: true })
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(stopping)
        expect(Exit.isFailure(yield* Fiber.await(writer))).toBe(true)
        expect(yield* next).toBe(shared.name)
        expect(yield* store.version(shared.name)).not.toBe(before)
        expect(Option.getOrNull(store.peek(shared.name))?.data).toBe(operation === "expire" ? undefined : 2)
        const cold = yield* Caches.make
        const read = yield* cold.read(shared.name, { ...timing, schema: Schema.Number, load: Effect.succeed(3) })
        expect(read).toMatchObject(
          operation === "expire" ? { data: 3, source: "network" } : { data: 2, source: "stored" },
        )
      }),
    ),
)

it.effect("interrupting a codec or a waiter releases the key before any commit", () =>
  persisted(
    Effect.gen(function* () {
      const store = yield* Caches.make
      const encoding = yield* Deferred.make<void>()
      const schema = Schema.Number.pipe(
        Schema.decodeTo(Schema.Number, {
          decode: SchemaGetter.transform((n) => n),
          encode: SchemaGetter.transformEffect((n) =>
            n === 2 ? Effect.andThen(Deferred.succeed(encoding, undefined), Effect.never) : Effect.succeed(n),
          ),
        }),
      )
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
    }),
  ),
)

it.effect("concurrent readers with different schemas receive values of their own type", () =>
  persisted(
    Effect.gen(function* () {
      const store = yield* Caches.make
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const key = Store.DataKey.make("shared")
      const n = yield* Effect.forkChild(
        store.read(key, {
          ...timing,
          schema: Schema.Number,
          load: Effect.as(Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(release)), 12),
        }),
      )
      yield* Deferred.await(entered)
      const s = yield* Effect.forkChild(
        store.read(key, { ...timing, schema: Schema.String, load: Effect.succeed("twelve") }),
        { startImmediately: true },
      )
      yield* Deferred.succeed(release, undefined)
      expect((yield* Fiber.join(n)).data).toBe(12)
      expect((yield* Fiber.join(s)).data).toBe("twelve")
    }),
  ),
)

it.effect.each(["item", "catalog"])("a cold store expiring %s invalidates the durable entry", (name) =>
  persisted(
    Effect.gen(function* () {
      const writer = yield* Caches.make
      const cold = yield* Caches.make
      const opts = { ...timing, schema: Schema.String, tags: () => ["catalog"] }
      const item = Store.DataKey.make("item")
      yield* writer.read(item, { ...opts, load: Effect.succeed("old") })
      yield* cold.expire([name])
      const next = yield* cold.read(item, { ...opts, load: Effect.succeed("new") })
      expect(next).toMatchObject({ data: "new", source: "network" })
    }),
  ),
)

it.effect("the adopted route entry can be expired by query name before a network read", () =>
  persisted(
    Effect.provide(
      Effect.gen(function* () {
        class Feed extends Query.Service<Feed>()("test/store-concurrency/Feed", { success: Schema.String }) {}
        const route = Route.define({ id: "feed", query: () => Route.query(Feed, {}) })
        const service = yield* Caches.make
        let calls = 0
        const program = Effect.gen(function* () {
          const key = Feed.keyOf({})!
          const router = yield* Router.make({
            routes: Route.tree([{ path: "/", route: route }]),
            hydrate: {
              identity: "",
              entries: [
                {
                  key,
                  query: Feed.definition.name,
                  lifetime: { freshFor: 60_000, usableFor: null },
                  result: { _tag: "Success", value: "initial" },
                },
              ],
            },
          })
          yield* router.firstScreen
          expect(calls).toBe(0)
          yield* Feed.invalidateAll
          expect(yield* Feed.get({})).toBe("fresh")
          expect(calls).toBeGreaterThan(0)
        })
        yield* program.pipe(
          Effect.provide(Navigation.layerMemory("https://app.test/")),
          Effect.provide(
            Feed.toLayer(() =>
              Effect.sync(() => {
                calls++
                return "fresh"
              }),
            ),
          ),
          Store.provide(service),
        )
      }),
      headless,
    ),
  ),
)

// A no-cache answer is drawn while it is validated.
it.effect("a history snapshot of a no-cache answer is drawn at once in a new document, and validated behind it", () =>
  persisted(
    Effect.provide(
      Effect.gen(function* () {
        let reload = false
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        class V extends Query.Service<V>()("test/store-concurrency/NoCacheV", { success: Schema.String }) {
          static readonly layer = this.toLayer((_, { respond }) =>
            Effect.gen(function* () {
              respond(new Headers({ "cache-control": "no-cache" }))
              if (!reload) return "old" as string
              yield* Deferred.succeed(entered, undefined)
              yield* Deferred.await(release)
              return "new"
            }),
          )
        }
        const route = Route.define({ id: "v", persist: true, query: () => Route.query(V, {}) })
        const open = Effect.fnUntraced(function* (state?: unknown) {
          const memory = yield* Navigation.makeMemory("https://app.test/v", { state, activation: "reload" })
          const store = yield* Caches.make
          const router = yield* Router.make({ routes: Route.tree([{ path: "/v", route: route }]) }).pipe(
            Effect.provideService(Navigation.Navigation, memory.backend),
            Store.provide(store),
            Effect.provide(yield* Layer.build(V.layer)),
          )
          return { memory, router }
        })
        const first = yield* open()
        yield* first.router.firstScreen
        reload = true
        const second = yield* open(first.memory.state())
        yield* Deferred.await(entered)
        expect(second.router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "old" })
        yield* Deferred.succeed(release, undefined)
        yield* Stream.runHead(
          Stream.filter(second.router.changes, ({ screen }) => screen._tag === "Ready" && screen.data === "new"),
        )
      }),
      headless,
    ),
  ),
)

it.effect.each(["no-store"])("a revalidation that says %s removes the previous history snapshot", (directive) =>
  persisted(
    Effect.provide(
      Effect.gen(function* () {
        const release = yield* Deferred.make<void>()
        class V extends Query.Service<V>()("test/store-concurrency/PrivateV", { success: Schema.String }) {
          static readonly layer = this.toLayer((_, { respond }) =>
            Effect.gen(function* () {
              yield* Deferred.await(release)
              respond(new Headers({ "cache-control": directive }))
              return "private" as string
            }),
          )
        }
        const route = Route.define({ id: "v", persist: true, query: () => Route.query(V, {}) })
        const memory = yield* Navigation.makeMemory("https://app.test/v", {
          activation: "reload",
          state: {
            adeptus: { data: { href: "/v", key: V.keyOf({})!, value: "public", version: "", usableUntil: 10000 } },
          },
        })
        const store = yield* Caches.make
        const router = yield* Router.make({ routes: Route.tree([{ path: "/v", route: route }]) }).pipe(
          Effect.provideService(Navigation.Navigation, memory.backend),
          Store.provide(store),
          Effect.provide(yield* Layer.build(V.layer)),
        )
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "public" })
        yield* Deferred.succeed(release, undefined)
        yield* Stream.runHead(
          Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" && screen.data === "private"),
        )
        expect(memory.state()).not.toHaveProperty(["adeptus", "data"])
      }),
      headless,
    ),
  ),
)

it.effect.each([{}, { usableUntil: 1 }])(
  "legacy and expired HTTP resource snapshots wait for validation (%j)",
  (stamp) =>
    persisted(
      Effect.provide(
        Effect.gen(function* () {
          class Details extends Query.Service<Details>()("test/store-concurrency/Details", {
            success: Schema.String,
            freshness: "http",
          }) {}
          class Doc extends Query.Service<Doc>()("test/store-concurrency/LegacyDoc", {
            success: Schema.String,
            staleTime: "1 minute",
          }) {
            static readonly layer = this.toLayer(() => Effect.succeed("document"))
          }
          const route = Route.define({
            id: "doc",
            persist: true,
            query: () => Route.query(Doc, {}),
            resources: () => ({ details: Route.query(Details, {}) }),
          })
          yield* TestClock.adjust("10 millis")
          const started = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          const store = yield* Caches.make
          const memory = yield* Navigation.makeMemory("https://app.test/v", {
            activation: "reload",
            state: {
              adeptus: {
                data: { key: Doc.keyOf({})!, href: "/v", value: "document", version: "" },
                resources: { details: { value: "obsolete", version: "", ...stamp } },
              },
            },
          })
          const router = yield* Router.make({ routes: Route.tree([{ path: "/v", route: route }]) }).pipe(
            Effect.provideService(Navigation.Navigation, memory.backend),
            Store.provide(store),
            Effect.provide(
              yield* Layer.build(
                Layer.mergeAll(
                  Doc.layer,
                  Details.toLayer(() =>
                    Effect.as(Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(release)), "fresh"),
                  ),
                ),
              ),
            ),
          )
          yield* Deferred.await(started)
          expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", resources: { details: { _tag: "Loading" } } })
          yield* Deferred.succeed(release, undefined)
        }),
        headless,
      ),
    ),
)

it.effect("collects idle entries and preserves visible keys", () =>
  persisted(
    Effect.gen(function* () {
      const store = yield* Caches.make
      yield* store.retainWhile((key) => key === "visible")
      for (const key of ["idle", "visible"]) yield* store.set(Store.key(key, Schema.Number), 1)
      yield* TestClock.adjust("10 minutes")
      expect(store.knows("idle")).toBe(false)
      expect(Option.getOrNull(store.peek("visible"))?.data).toBe(1)
    }),
  ),
)
