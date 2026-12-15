import { Clock, Deferred, Effect, Layer, Option, Schema, SchemaGetter, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { read } from "../../src/core/query/Read"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { ownState } from "../../src/core/router/history/Entry"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { Page, WebRouter } from "../../src/web"
import { payloadText } from "../support/html"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { headless } from "../support/headless"

const url = "https://fixture.test/"
const policy = (directive: string) => new Headers({ "cache-control": directive })
const limit = policy("max-age=1, must-revalidate")
const shell = DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>")
const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))

it("no-store holds over an explicit staleTime: not in memory, the history entry or KV", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const query = Query.define("qa/t1", {
        success: Schema.String,
        staleTime: "1 minute",
        fetch: (_, { respond }) =>
          Effect.sync(() => {
            respond(policy("no-store"))
            return "VALOR_QA_42"
          }),
      })
      const route = Route.define({ id: "page", persist: true, query: () => Route.query(query, {}) })
      const history = yield* Navigation.makeMemory(url)
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) }).pipe(
        Effect.provideService(Navigation.Navigation, history.backend),
        Effect.provide(Store.ports(Caches.over(Caches.keyValueStorage))),
      )
      yield* router.firstScreen
      const kv = yield* KeyValueStore.KeyValueStore
      const rows = yield* Effect.forEach(yield* kv.keys, (key) => kv.get(key))
      const key = yield* query.keyOfEffect({})
      expect({
        memory: Option.isSome(router.store.peek(key)),
        history: ownState(history.state()).data?.value,
        kv: rows.some((row) => row?.includes("VALOR_QA_42")),
      }).toEqual({ memory: false, history: undefined, kv: false })
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(KeyValueStore.layerMemory, headless))),
  ))

it.each([
  ["none", Store.none],
  ["memory", Store.ports(Caches.memory)],
] as const)("a parent read counts the time it waited after its child (%s)", (_, cache) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const child = Query.define("qa/t2/child", {
        success: Schema.Number,
        fetch: (_, { respond }) =>
          Effect.sync(() => {
            respond(limit)
            return 1
          }),
      })
      const parent = Query.define("qa/t2/parent", {
        success: Schema.Number,
        fetch: () =>
          Effect.gen(function* () {
            const value = yield* Effect.orDie(child.get({}))
            yield* TestClock.adjust("3 seconds")
            return value
          }),
      })
      const answer = yield* read(parent.definition, {}, yield* parent.fetcher)
      expect(answer.lifetime).toEqual({ freshFor: 0, usableFor: 0 })
    }).pipe(Effect.scoped, Effect.provide(cache), Effect.provide(TestClock.layer())),
  ),
)

it("the first screen drawn with the render's answer keeps its time to live in the entry", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const reads = { count: 0 }
      const query = Query.define("qa/t3", {
        success: Schema.Number,
        fetch: (_, { respond }) =>
          Effect.sync(() => {
            respond(policy("max-age=60"))
            return ++reads.count
          }),
      })
      const route = Route.define({ id: "page", persist: true, query: () => Route.query(query, {}) })
      const app = WebRouter.define({
        router: routerOf([{ path: "/", route }]),
        pages: {
          page: { views: { ready: Page.template(route, (p, ui) => ui.el("b", {}, String(p.data))) } },
        },
      })
      const response = yield* served(ServerRouter.handler(app, {}), shell)(new Request(url))
      const raw = payload(payloadText(yield* Effect.promise(() => response.text())))
      const history = yield* Navigation.makeMemory(url)
      const router = yield* Router.make({ routes: app.tree, hydrate: raw }).pipe(
        Effect.provideService(Navigation.Navigation, history.backend),
      )
      yield* router.firstScreen
      expect(reads.count).toBe(1)
      const remaining = (ownState(history.state()).data?.usableUntil ?? 0) - (yield* Clock.currentTimeMillis)
      expect(remaining).toBe(60_000)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.none, headless)), Effect.provide(TestClock.layer())),
  ))

it("the entry's copy expires counted from the read, not after its encoder", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const start = yield* Clock.currentTimeMillis
      const codec = Schema.Number.pipe(
        Schema.decodeTo(Schema.Number, {
          decode: SchemaGetter.transform((n) => n),
          encode: SchemaGetter.transformEffect((n) => TestClock.adjust(1500).pipe(Effect.as(n))),
        }),
      )
      const query = Query.define("qa/t4", {
        success: codec,
        fetch: (_, { respond }) =>
          Effect.sync(() => {
            respond(limit)
            return 1
          }),
      })
      const route = Route.define({ id: "page", persist: true, query: () => Route.query(query, {}) })
      const history = yield* Navigation.makeMemory(url)
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) }).pipe(
        Effect.provideService(Navigation.Navigation, history.backend),
      )
      yield* router.firstScreen
      // Leaving out a copy that already expired keeps the contract too.
      expect(ownState(history.state()).data?.usableUntil ?? 0).toBeLessThanOrEqual(start + 1000)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.none, headless)), Effect.provide(TestClock.layer())),
  ))

it("an older encoder that ends after a later read writes nothing and draws nothing", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const count = { reads: 0 }
      const codec = Schema.Number.pipe(
        Schema.decodeTo(Schema.Number, {
          decode: SchemaGetter.transform((n) => n),
          encode: SchemaGetter.transformEffect((n) => {
            if (n !== 2) return Effect.succeed(n)
            return Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)), Effect.as(n))
          }),
        }),
      )
      const query = Query.define("qa/t5", {
        success: codec,
        fetch: (_, { respond }) =>
          Effect.sync(() => {
            count.reads++
            if (count.reads < 3) respond(policy("max-age=60"))
            else respond(policy("no-store"))
            return count.reads
          }),
      })
      const route = Route.define({ id: "page", persist: true, query: () => Route.query(query, {}) })
      const history = yield* Navigation.makeMemory(url)
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) }).pipe(
        Effect.provideService(Navigation.Navigation, history.backend),
      )
      yield* router.firstScreen
      const key = yield* query.keyOfEffect({})
      yield* router.store.expire([key])
      yield* Deferred.await(entered)
      yield* router.store.expire([key])
      yield* Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" && screen.data === 3))
      expect(ownState(history.state()).data).toBeUndefined()
      yield* Deferred.succeed(release, undefined)
      yield* TestClock.adjust(1)
      const screen = router.snapshot().screen
      expect([screen._tag === "Ready" && screen.data, ownState(history.state()).data?.value]).toEqual([3, undefined])
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.none, headless)), Effect.provide(TestClock.layer())),
  ))

it("a write the entry cannot keep takes the router's older copy away", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const count = { reads: 0 }
      const query = Query.define("qa/h6", {
        success: Schema.Number,
        fetch: (_, { respond }) =>
          Effect.sync(() => {
            respond(policy("max-age=60"))
            return ++count.reads
          }),
      })
      const route = Route.define({ id: "page", persist: true, query: () => Route.query(query, {}) })
      const history = yield* Navigation.makeMemory(url)
      // As a browser over its quota: the second answer does not fit in the entry.
      const backend: typeof history.backend = {
        ...history.backend,
        setState: (state) =>
          ownState(state).data?.value === 2 ? Effect.succeed(false) : history.backend.setState(state),
      }
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) }).pipe(
        Effect.provideService(Navigation.Navigation, backend),
      )
      yield* router.firstScreen
      expect(ownState(history.state()).data?.value).toBe(1)
      yield* router.store.expire([yield* query.keyOfEffect({})])
      yield* Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" && screen.data === 2))
      yield* TestClock.adjust(1)
      expect(ownState(history.state()).data).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.none, headless)), Effect.provide(TestClock.layer())),
  ))

it("a resource snapshot expires counted from the read before encoding the page", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const start = yield* Clock.currentTimeMillis
      const codec = Schema.Number.pipe(
        Schema.decodeTo(Schema.Number, {
          decode: SchemaGetter.transform((n) => n),
          encode: SchemaGetter.transformEffect((n) => TestClock.adjust(1500).pipe(Effect.as(n))),
        }),
      )
      const query = Query.define("qa/t4", {
        success: codec,
        fetch: (_, { respond }) =>
          Effect.sync(() => {
            respond(limit)
            return 1
          }),
      })
      const detail = Query.define("qa/detail-ttl", { success: Schema.Number, fetch: () => Effect.succeed(7) })
      const key = yield* query.keyOfEffect({})
      const keyDetail = yield* detail.keyOfEffect({})
      const route = Route.define({
        id: "page",
        persist: true,
        query: () => Route.query(query, {}),
        resources: () => ({ detail: Route.query(detail, {}) }),
      })
      const history = yield* Navigation.makeMemory(url)
      const router = yield* Router.make({
        routes: Route.tree([{ path: "/", route }]),
        hydrate: {
          identity: "",
          receivedAt: start,
          initialData: [
            {
              key,
              query: query.definition.name,
              value: 1,
              storable: true,
              lifetime: { freshFor: 60000, usableFor: null },
            },
          ],
          entries: [
            {
              key: keyDetail,
              query: detail.definition.name,
              result: { _tag: "Success", value: 7 },
              lifetime: { freshFor: 1000, usableFor: 1000 },
            },
          ],
        },
      }).pipe(Effect.provideService(Navigation.Navigation, history.backend))
      yield* router.firstScreen
      // Leaving out a copy that already expired keeps the contract too.
      expect(ownState(history.state()).resources?.detail?.usableUntil ?? 0).toBeLessThanOrEqual(start + 1000)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.none, headless)), Effect.provide(TestClock.layer())),
  ))

it("a delayed history encoder for a resource keeps its newer display", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const count = { reads: 0 }
      const codec = Schema.Number.pipe(
        Schema.decodeTo(Schema.Number, {
          decode: SchemaGetter.transform((n) => n),
          encode: SchemaGetter.transformEffect((n) => {
            if (n !== 2) return Effect.succeed(n)
            return Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)), Effect.as(n))
          }),
        }),
      )
      const query = Query.define("qa/t5", {
        success: codec,
        fetch: (_, { respond }) =>
          Effect.sync(() => {
            count.reads++
            respond(policy(["max-age=60", "max-age=60"][count.reads - 1] ?? "no-store"))
            return count.reads
          }),
      })
      const route = Route.define({
        id: "page",
        persist: true,
        load: () => Effect.succeed(0),
        resources: () => ({ detail: Route.query(query, {}) }),
      })
      const history = yield* Navigation.makeMemory(url)
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) }).pipe(
        Effect.provideService(Navigation.Navigation, history.backend),
      )
      yield* router.firstScreen
      yield* Stream.runHead(
        Stream.filter(
          router.changes,
          ({ screen }) =>
            screen._tag === "Ready" && screen.resources.detail?._tag === "Ready" && screen.resources.detail.value === 1,
        ),
      )
      const key = yield* query.keyOfEffect({})
      yield* router.store.expire([key])
      yield* Deferred.await(entered)
      yield* router.store.expire([key])
      yield* Stream.runHead(
        Stream.filter(
          router.changes,
          ({ screen }) =>
            screen._tag === "Ready" && screen.resources.detail?._tag === "Ready" && screen.resources.detail.value === 3,
        ),
      )
      expect(ownState(history.state()).resources?.detail).toBeUndefined()
      yield* Deferred.succeed(release, undefined)
      yield* TestClock.adjust(1)
      const screen = router.snapshot().screen
      expect(screen).toMatchObject({ _tag: "Ready", resources: { detail: { _tag: "Ready", value: 3 } } })
      expect(ownState(history.state()).resources?.detail).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.none, headless)), Effect.provide(TestClock.layer())),
  ))
