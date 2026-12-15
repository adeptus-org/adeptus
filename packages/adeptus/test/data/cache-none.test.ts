// The cache that keeps nothing, the server default: every read loads, one load per
// key is still shared, and an expiry still reaches what a screen shows.
import { Deferred, Effect, Exit, Fiber, Layer, MutableRef, Option, PubSub, Schema, Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as Freshness from "../../src/core/cache/Freshness"
import { headless } from "../support/headless"

const overNone = <A>(program: Effect.Effect<A, unknown, Store.Store | Store.Ports | Scope.Scope>) =>
  program.pipe(Effect.provide(Layer.effect(Store.Store, Store.fromPorts).pipe(Layer.provideMerge(Store.none))))

const k = Store.DataKey.make("k")
const options = { staleMillis: 60_000, force: false }

describe("Cache.none", () => {
  it.effect("keeps nothing: every read loads, and its answer is nobody's to keep", () =>
    overNone(
      Effect.gen(function* () {
        const store = yield* Store.Store
        const loads = MutableRef.make(0)
        const load = Effect.sync(() => MutableRef.incrementAndGet(loads))
        const first = yield* store.read(k, { ...options, load })
        const second = yield* store.read(k, { ...options, load })
        expect([first.data, second.data]).toEqual([1, 2])
        expect(first).toMatchObject({
          source: "network",
          keep: false,
          storable: true,
          lifetime: { freshFor: 60_000, usableFor: null },
        })
        expect(Option.isNone(store.peek(k))).toBe(true)
        expect(store.knows(k)).toBe(false)
        expect(yield* store.holds(k)).toBe(false)
        // What its response said of its timing travels with the answer.
        const noStore = yield* store.read(k, {
          ...options,
          load,
          freshness: () => Freshness.fromHeaders(new Headers({ "cache-control": "no-store" })),
        })
        expect(noStore.storable).toBe(false)
      }),
    ),
  )

  it.effect("shares one load among the reads that ask while it runs", () =>
    overNone(
      Effect.gen(function* () {
        const store = yield* Store.Store
        const gate = yield* Deferred.make<void>()
        const loads = MutableRef.make(0)
        const load = Effect.andThen(
          Deferred.await(gate),
          Effect.sync(() => MutableRef.incrementAndGet(loads)),
        )
        const a = yield* Effect.forkChild(store.read(k, { ...options, load }))
        const b = yield* Effect.forkChild(store.read(k, { ...options, load }))
        yield* Effect.yieldNow
        yield* Deferred.succeed(gate, undefined)
        expect([(yield* Fiber.join(a)).data, (yield* Fiber.join(b)).data]).toEqual([1, 1])
      }),
    ),
  )

  it.effect("loads again a key made old while its load ran", () =>
    overNone(
      Effect.gen(function* () {
        const store = yield* Store.Store
        const gate = yield* Deferred.make<void>()
        const loads = MutableRef.make(0)
        const load = Effect.gen(function* () {
          const n = MutableRef.incrementAndGet(loads)
          if (n === 1) yield* Deferred.await(gate)
          return n
        })
        const reading = yield* Effect.forkChild(store.read(k, { ...options, load }))
        yield* Effect.yieldNow
        yield* store.expire([k])
        yield* Deferred.succeed(gate, undefined)
        expect((yield* Fiber.join(reading)).data).toBe(2)
      }),
    ),
  )

  it.effect(
    "tells of an expiry the names asked for and the keys known under them, and forgets them once nobody retains them",
    () =>
      overNone(
        Effect.gen(function* () {
          const store = yield* Store.Store
          const watching = yield* Scope.make()
          yield* store.retainWhile((key) => key === "shown").pipe(Scope.provide(watching))
          yield* store.read(Store.DataKey.make("shown"), {
            ...options,
            load: Effect.succeed(1),
            tags: () => ["family"],
          })
          yield* store.read(Store.DataKey.make("hidden"), {
            ...options,
            load: Effect.succeed(1),
            tags: () => ["family"],
          })
          const events = yield* store.expirations
          expect([...(yield* store.expire(["family"]))].sort()).toEqual(["hidden", "shown"])
          expect((yield* PubSub.take(events)).keys).toEqual(["family", "shown", "hidden"])
          // Its last consumer gone: what nobody retains is forgotten.
          yield* Scope.close(watching, Exit.void)
          expect(yield* store.expire(["family"])).toEqual([])
          // Nothing is held: what it would write is not written.
          yield* store.set(Store.key("shown", Schema.Number), 3)
          expect(Option.isNone(store.peek("shown"))).toBe(true)
        }),
      ),
  )

  it.effect("refuses two readers of one key with different schemas, as a cache that keeps would", () =>
    overNone(
      Effect.gen(function* () {
        const store = yield* Store.Store
        const gate = yield* Deferred.make<void>()
        const shared = Store.DataKey.make("shared")
        const first = yield* Effect.forkChild(
          store.read(shared, { ...options, schema: Schema.Number, load: Effect.as(Deferred.await(gate), 1) }),
        )
        yield* Effect.yieldNow
        const second = yield* Effect.exit(
          store.read(shared, { ...options, schema: Schema.String, load: Effect.succeed("one") }),
        )
        expect(Exit.isFailure(second) && Exit.hasDies(second)).toBe(true)
        yield* Deferred.succeed(gate, undefined)
        expect((yield* Fiber.join(first)).data).toBe(1)
      }),
    ),
  )

  // Live: the reload behind the screen is waited for on the real clock.
  it.live("under a router, an action that names a tag reloads what the screen shows under it", () =>
    Effect.gen(function* () {
      const server = { title: "one" }
      const titlesTag = Query.tag("titles")
      const Title = Query.define("cache-none/title", {
        success: Schema.String,
        tags: () => [titlesTag],
        fetch: () => Effect.sync(() => server.title),
      })
      const page = Route.define({
        id: "page",
        query: () => Route.query(Title, {}),
        actions: ({ action }) => ({
          rename: action({
            run: () =>
              Effect.sync(() => {
                server.title = "two"
              }),
            invalidates: () => [titlesTag],
          }),
        }),
      })
      const memory = yield* Navigation.makeMemory("https://app.test/")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(
        Effect.provideService(Navigation.Navigation, memory.backend),
      )
      yield* router.firstScreen
      const shown = () =>
        Option.getOrUndefined(
          Option.map(
            Option.liftPredicate(router.snapshot().screen, (screen) => screen._tag === "Ready"),
            (screen) => screen._tag === "Ready" && screen.data,
          ),
        )
      expect(shown()).toBe("one")
      yield* router.act(page, "rename", "/")
      yield* Effect.repeat(Effect.sleep("2 millis"), { until: () => shown() === "two", times: 200 })
      expect(shown()).toBe("two")
    }).pipe(Effect.provide(Layer.mergeAll(Store.none, headless))),
  )
})
