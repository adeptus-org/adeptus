// A cache of the app's own, written against the public API alone: `@adeptus/core`,
// `@adeptus/core/advanced` and the port in `@adeptus/core/cache`. It keeps what is set
// or updated by key, typed by the key and checked against the contract its reader
// claimed, over the cache that keeps nothing for everything else.
import { Cause, Effect, Exit, Layer, Option, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { tagOf } from "../../src/core/query/Key"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { Page, WebRouter } from "../../src/web"
import { DocumentShell, served } from "../support/served"
import { payloadText } from "../support/html"
import { routerOf } from "../support/router"
import { headless } from "../support/headless"

/** The adapter: what keys were set to, by name, as the types their keys promise. */
const keeping = (kept: Map<string, unknown>): Layer.Layer<Cache.Cache, never, never> =>
  Layer.effect(
    Cache.Cache,
    Effect.gen(function* () {
      const base = yield* Cache.Cache
      const owners = new Map<string, object>()
      const ownerOf = <A>(key: Cache.CacheKey<A>) => owners.get(key.name) ?? Cache.contractOf(key).owner
      const set = <A>(key: Cache.CacheKey<A>, data: A) =>
        Effect.map(Cache.decodeWith(key, ownerOf(key), data), (value) => {
          kept.set(key.name, value)
        })
      const adapter: Cache.CacheShape = {
        ...base,
        claim: (name, owner, schema) =>
          Effect.andThen(
            base.claim(name, owner, schema),
            Effect.sync(() => {
              if (!owners.has(name)) owners.set(name, owner)
            }),
          ),
        set,
        update: (key, change) =>
          Option.match(Option.fromUndefinedOr(kept.get(key.name)), {
            onNone: () => Effect.void,
            onSome: (held) =>
              Effect.flatMap(Cache.decodeWith(key, ownerOf(key), held), (value) => set(key, change(value))),
          }),
      }
      return adapter
    }),
  ).pipe(Layer.provide(Cache.none))

const counter = Route.define({
  id: "counter",
  key: () => "counter",
  dataSchema: Schema.Number,
  load: () => Effect.succeed(1),
})
const url = new URL("https://app.test/")

it("sets and updates by key, typed by it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const kept = new Map<string, unknown>()
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: counter }]) }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Store.layer.pipe(Layer.provideMerge(Store.ports(keeping(kept)))),
            Navigation.layerMemory(url.href),
          ),
        ),
      )
      yield* router.firstScreen
      const key = yield* counter.cacheKeyEffect({ params: {}, url })
      yield* router.store.set(key, 5)
      yield* router.store.update(key, (n) => n + 1)
      expect(kept.get(key.name)).toBe(6)
      // Another contract under the same name is refused: a defect, nothing written.
      const other = Store.key(key.name, Schema.String)
      const exit = yield* Effect.exit(router.store.set(other, "six"))
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("InvalidCacheWrite")
      expect(kept.get(key.name)).toBe(6)
    }).pipe(Effect.scoped, Effect.provide(headless)),
  ))

const publicResult = ({ data, keep, storable, lifetime, version, at, builtFrom }: Cache.Landed): Cache.Landed => ({
  data,
  keep,
  storable,
  lifetime,
  version,
  at,
  builtFrom,
})

const adapter = (resultOf: (answer: Cache.Landed, landing: Cache.Landing) => Cache.Landed) =>
  Layer.effect(
    Cache.Cache,
    Effect.map(Cache.Cache, (base) => ({
      ...base,
      current: () => {
        const current = base.current()
        return {
          ...current,
          commit: (...args: Parameters<Cache.CacheSession["commit"]>) =>
            Effect.map(
              current.commit(...args),
              Option.map((answer) => resultOf(answer, args[2])),
            ),
        }
      },
    })),
  ).pipe(Layer.provide(Cache.none))

it.each([
  { name: "direct dependencies from the adapter", cache: adapter(publicResult), queries: ["source"] },
  {
    name: "transitive observations from a public adapter",
    cache: adapter((answer, landing) => ({
      ...publicResult(answer),
      inputs: landing.inputs ?? [...landing.reads.keys()],
    })),
    queries: ["source", "origin"],
  },
  { name: "transitive observations of the exact read", cache: Cache.none, queries: ["source", "origin"] },
])("ships $name", async ({ cache, queries }) => {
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
  const response = await Effect.runPromise(handle(new Request("https://app.test/")).pipe(Effect.provide(headless)))
  const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(payloadText(await response.text()))
  expect(payload.entries[0]?.builtFrom).toEqual(queries.map(tagOf))
  expect(payload.initialData).toBeUndefined()
})
