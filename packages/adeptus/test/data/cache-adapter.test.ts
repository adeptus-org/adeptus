// A storage of the app's own, written against the public API alone: `@adeptus/core`,
// `@adeptus/core/advanced` and the port in `@adeptus/core/cache`. It keeps text by key
// and hears what another writer changed; versions, contracts and expiry stay the
// framework's, over it.
import { Cause, Context, Effect, Exit, HashMap, Layer, Option, PubSub, Ref, Schedule, Schema, Stream } from "effect"
import type { Scope } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { tagOf } from "../../src/core/query/Key"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import { Cache as CacheService } from "../../src/core/cache/CachePort"
import type { CacheSession, Landed, Landing } from "../../src/core/cache/CachePort"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { Page, WebRouter } from "../../src/web"
import { DocumentShell, served } from "../support/served"
import { payloadText } from "../support/html"
import { routerOf } from "../support/router"
import { headless } from "../support/headless"

/** One storage, as several writers reach it (tabs over one `localStorage`): what it
 * keeps by key, and which writer changed which key. */
interface Shared {
  readonly kept: Ref.Ref<HashMap.HashMap<Store.DataKey, string>>
  readonly written: PubSub.PubSub<{ readonly by: object; readonly key: string }>
}

const shared: Effect.Effect<Shared> = Effect.all({
  kept: Ref.make(HashMap.empty<Store.DataKey, string>()),
  written: PubSub.unbounded<{ readonly by: object; readonly key: string }>(),
})

/** The adapter: one writer of the shared storage, hearing what the others write. */
const writer = ({ kept, written }: Shared): Layer.Layer<Cache.CacheStorage> =>
  Layer.sync(Cache.CacheStorage, () => {
    const me = {}
    return Cache.CacheStorage.of({
      get: (key) => Effect.map(Ref.get(kept), HashMap.get(key)),
      set: (key, value) =>
        Effect.andThen(Ref.update(kept, HashMap.set(key, value)), PubSub.publish(written, { by: me, key })),
      remove: (key) => Effect.andThen(Ref.update(kept, HashMap.remove(key)), PubSub.publish(written, { by: me, key })),
      changes: Effect.map(PubSub.subscribe(written), (subscription) =>
        Stream.fromSubscription(subscription).pipe(
          Stream.filter((change) => change.by !== me),
          Stream.map((change) => Store.DataKey.make(change.key)),
        ),
      ),
    })
  })

/** A store over the framework's cache, over one writer of the shared storage. */
const storeOver = (storage: Shared): Effect.Effect<Store.StoreShape, never, Scope.Scope> =>
  Effect.map(Layer.build(Store.layer.pipe(Layer.provide(Store.ports(Cache.over(writer(storage)))))), (context) =>
    Context.get(context, Store.Store),
  )

const counter = Route.define({
  id: "counter",
  load: { key: () => "counter", success: Schema.Number, run: () => Effect.succeed(1) },
})
const url = new URL("https://app.test/")

it.effect("sets and updates by key, typed by it, over the app's storage", () =>
  Effect.gen(function* () {
    const storage = yield* shared
    // Its services last as long as the test, not only while the router is made.
    const services = yield* Layer.build(
      Layer.mergeAll(
        Store.layer.pipe(Layer.provideMerge(Store.ports(Cache.over(writer(storage))))),
        Navigation.layerMemory(url.href),
      ),
    )
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: counter }]) }).pipe(
      Effect.provide(services),
    )
    yield* router.firstScreen
    const key = yield* counter.cacheKeyEffect({ params: {}, url })
    yield* router.store.set(key, 5)
    yield* router.store.update(key, (n) => n + 1)
    expect(Option.getOrNull(router.store.peek(key.name))?.data).toBe(6)
    // Another contract under the same name is refused: a defect, nothing written.
    const other = Store.key(key.name, Schema.String)
    const exit = yield* Effect.exit(router.store.set(other, "six"))
    expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("InvalidCacheWrite")
    // Its versions are the framework's, kept in the app's storage.
    expect(HashMap.size(yield* Ref.get(storage.kept))).toBeGreaterThan(0)
  }).pipe(Effect.provide(headless)),
)

// Live: the other writer's feed reaches `here` on a fiber of its own, waited for on the real clock.
it.live("draws what another writer kept, and lets go of what it changed, and only that", () =>
  Effect.gen(function* () {
    const storage = yield* shared
    const key = Store.key("lesson", Schema.String)
    const here = yield* storeOver(storage)
    const there = yield* storeOver(storage)
    const lesson = (value: string, force: boolean) => ({
      staleMillis: 60_000,
      force,
      schema: Schema.String,
      load: Effect.succeed(value),
    })
    yield* here.read(key.name, lesson("here", false))
    yield* there.read(key.name, lesson("there", true))
    // `here` holds a value whose version moved in the storage: it lets go of it once
    // its feed tells it, on a fiber of its own that needs a turn to run.
    const held = yield* Effect.sync(() => here.peek(key.name)).pipe(
      Effect.repeat({ until: Option.isNone, schedule: Schedule.spaced("5 millis"), times: 200 }),
    )
    expect(Option.isNone(held)).toBe(true)
    // What `there` wrote itself it does not hear back: it still holds it.
    expect(Option.getOrNull(there.peek(key.name))?.data).toBe("there")
    // The next read finds what `there` wrote, in the storage.
    const read = yield* here.read(key.name, lesson("network", false))
    expect({ data: read.data, source: read.source }).toEqual({ data: "there", source: "stored" })
  }).pipe(Effect.provide(headless)),
)

// A cache listens to its storage from the moment it is made: a change another writer
// makes before the cache's first turn to run is heard all the same.
it.effect("hears a change another writer makes right after the cache is made", () =>
  Effect.gen(function* () {
    const storage = yield* shared
    const key = Store.key("lesson", Schema.String)
    const here = yield* storeOver(storage)
    const there = yield* storeOver(storage)
    const lesson = (value: string, force: boolean) => ({
      staleMillis: 60_000,
      force,
      schema: Schema.String,
      load: Effect.succeed(value),
    })
    yield* here.read(key.name, lesson("here", false))
    yield* there.read(key.name, lesson("there", true))
    const held = yield* Effect.sync(() => here.peek(key.name)).pipe(Effect.repeat({ until: Option.isNone, times: 200 }))
    expect(Option.isNone(held)).toBe(true)
  }).pipe(Effect.provide(headless)),
)

const publicResult = ({ data, keep, storable, lifetime, version, at, builtFrom }: Landed): Landed => ({
  data,
  keep,
  storable,
  lifetime,
  version,
  at,
  builtFrom,
})

// A `Cache` whose sessions change what a commit answers: the SSR boundary ships what
// the answer says the read observed.
const adapter = (resultOf: (answer: Landed, landing: Landing) => Landed) =>
  Layer.effect(
    CacheService,
    Effect.map(CacheService, (base) => ({
      ...base,
      current: () => {
        const current = base.current()
        return {
          ...current,
          commit: (...args: Parameters<CacheSession["commit"]>) =>
            Effect.map(
              current.commit(...args),
              Option.map((answer) => resultOf(answer, args[2])),
            ),
        }
      },
    })),
  ).pipe(Layer.provide(Cache.none))

it.effect.each([
  { name: "direct dependencies from the answer", cache: adapter(publicResult), queries: ["source"] },
  {
    name: "transitive observations the answer tells",
    cache: adapter((answer, landing) => ({
      ...publicResult(answer),
      inputs: landing.inputs ?? [...landing.reads.keys()],
    })),
    queries: ["source", "origin"],
  },
  { name: "transitive observations of the exact read", cache: Cache.none, queries: ["source", "origin"] },
])("ships $name", ({ cache, queries }) =>
  Effect.gen(function* () {
    const origin = Query.define("origin", { success: Schema.Number, fetch: () => Effect.succeed(1) })
    const child = Query.define("source", { success: Schema.Number, fetch: () => Effect.orDie(origin.get({})) })
    const parent = Query.define("total", { success: Schema.Number, fetch: () => Effect.orDie(child.get({})) })
    const page = Route.define({ id: "page", query: () => Route.query(parent, {}) })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: { page: { views: { ready: Page.template(page, (p, ui) => ui.el("h1", {}, p.data)) } } },
    })
    const shell = DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>")
    const handle = served(ServerRouter.handler(app, { cache }), shell)
    const response = yield* handle(new Request("https://app.test/")).pipe(Effect.provide(headless))
    const text = yield* Effect.promise(() => response.text())
    const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(payloadText(text))
    expect(payload.entries[0]?.builtFrom).toEqual(queries.map(tagOf))
    expect(payload.initialData).toBeUndefined()
  }),
)
