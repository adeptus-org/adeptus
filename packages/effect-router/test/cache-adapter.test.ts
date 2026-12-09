// A cache of the app's own, written against the public API alone: `effect-router` and
// `effect-router/advanced`. It keeps what is set or updated by key, typed by the key
// and checked against the contract its reader claimed, over the cache that keeps
// nothing for everything else.
import { Cause, Effect, Exit, Layer, Option, Schema } from "effect"
import { expect, it } from "vitest"
import { Route, Router, Session } from "../src"
import { Cache, Navigation, Store } from "../src/advanced"

/** The adapter: what keys were set to, by name, as the types their keys promise. */
const keeping = (kept: Map<string, unknown>): Layer.Layer<Cache.Cache, never, never> =>
  Layer.effect(Cache.Cache, Effect.gen(function*() {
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
        Effect.andThen(base.claim(name, owner, schema), Effect.sync(() => {
          if (!owners.has(name)) owners.set(name, owner)
        })),
      set,
      update: (key, change) =>
        Option.match(Option.fromUndefinedOr(kept.get(key.name)), {
          onNone: () => Effect.void,
          onSome: (held) => Effect.flatMap(Cache.decodeWith(key, ownerOf(key), held), (value) => set(key, change(value))),
        }),
    }
    return adapter
  })).pipe(Layer.provide(Cache.none))

const counter = Route.define({ id: "counter", key: () => "counter", dataSchema: Schema.Number, load: () => Effect.succeed(1) })
const url = new URL("https://app.test/")


it("sets and updates by key, typed by it", () =>
  Effect.runPromise(Effect.gen(function*() {
    const kept = new Map<string, unknown>()
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: counter }]) }).pipe(
      Effect.provide(Layer.mergeAll(Store.layer.pipe(Layer.provideMerge(Store.ports(keeping(kept)))), Navigation.layerMemory(url.href))))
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
  }).pipe(Effect.scoped, Effect.provide(Session.anonymous))))
