import { Effect, Exit, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { KeyValueStore, Persistence } from "effect/persistence"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { AnyRoute, RoutesOfTree, RouterService } from "../../src"
import * as Caches from "../../src/cache"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

class Missing extends Schema.TaggedError<Missing>()("Missing", { where: Schema.Literals(["origin", "destination"]) }) {}

// The item, its details and a resource that may fail: queries, so a page keeps them
// in its history entry (`persist: true`) with their own schemas.
class ItemById extends Query.Service<ItemById>()("test/router/ItemById", {
  args: { n: Schema.Number },
  success: Schema.String,
  error: Missing,
  staleTime: "50 millis",
}) {}
class DetailsOf extends Query.Service<DetailsOf>()("test/router/DetailsOf", {
  args: { n: Schema.Number },
  success: Schema.String,
  staleTime: "50 millis",
}) {}
class BrokenOf extends Query.Service<BrokenOf>()("test/router/BrokenOf", {
  args: { n: Schema.Number },
  success: Schema.String,
  error: Missing,
  staleTime: "50 millis",
}) {}
const itemKey = (n: number) => ItemById.keyOf({ n })!

/** Routes whose loads are counted and can be told to fail. */
function fixture() {
  const loads: Array<string> = []
  const failing = new Map<string, Missing>()
  const slow = (label: string) =>
    Effect.gen(function* () {
      loads.push(label)
      yield* Effect.sleep("20 millis")
      const failure = failing.get(label)
      if (failure) return yield* failure
      return label
    })
  const home = Route.define({ id: "home", load: { staleTime: "1 minute", run: () => slow("home") } })
  const item = Route.define({
    id: "item",
    params: Schema.Struct({ n: Schema.FiniteFromString }),
    query: ({ params }) => Route.query(ItemById, { n: params.n }),
    resources: ({ params }) => ({
      details: Route.query(DetailsOf, { n: params.n }),
      broken: Route.query(BrokenOf, { n: params.n }),
    }),
    persist: true,
    onLoadError: (error) => error.where,
  })
  const feed = Route.define({ id: "feed", load: () => slow("feed"), commit: "immediate" })
  // A child of the item, showing the same item under the same key.
  const itemEdit = Route.define({
    id: "item-edit",
    params: Schema.Struct({ n: Schema.FiniteFromString }),
    query: ({ params }) => Route.query(ItemById, { n: params.n }),
  })
  const fresh = Route.define({ id: "new-item", load: () => slow("new") })
  const queries = Layer.mergeAll(
    ItemById.toLayer(({ n }) => slow(`item ${n}`)),
    // Slower than the item itself: the screen is drawn without it.
    DetailsOf.toLayer(({ n }) =>
      Effect.as(Effect.sleep("40 millis"), `details ${n}`).pipe(
        Effect.tap(Effect.sync(() => loads.push(`details ${n}`))),
      ),
    ),
    BrokenOf.toLayer(({ n }) => (n === 13 ? Effect.fail(new Missing({ where: "destination" })) : Effect.succeed("ok"))),
  )
  return {
    loads,
    failing,
    queries,
    routes: Route.tree([
      { path: "/", route: home },
      { path: "/items/:n", route: item },
      { path: "/items/new", route: fresh },
      { path: "/feed", route: feed },
      { path: "/items/:n/edit", route: itemEdit },
    ]),
  }
}

type Fixture = ReturnType<typeof fixture>
type R = RoutesOfTree<Fixture["routes"]>
type Memory = Effect.Success<ReturnType<typeof Navigation.makeMemory>>

function withRouter<A>(
  start: string,
  body: (router: RouterService<R>, memory: Memory, f: Fixture) => Effect.Effect<A, unknown>,
  entry: {
    readonly state?: unknown
    readonly activation?: "reload" | "push"
    readonly wait?: boolean
    /** Runs against the data cache before the router starts, as an earlier document would have. */
    readonly before?: Effect.Effect<void, never, Store.Store | Store.Ports | KeyValueStore.KeyValueStore>
  } = {},
) {
  const f = fixture()
  const program = Effect.gen(function* () {
    // Time is the test's, not the machine's: a fiber moves the TestClock a millisecond
    // a turn, so every sleep (a loader's, the test's own) ends in the order its
    // durations say, however busy the machine is.
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    if (entry.before) yield* entry.before
    const memory = yield* Navigation.makeMemory(`https://app.test${start}`, entry)
    const router = yield* Router.make({ routes: f.routes }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    if (entry.wait !== false) yield* settle(router)
    return yield* body(router, memory, f)
    // The queries live as long as the router: a load still running as it starts
    // goes on with them.
  }).pipe(Effect.provide(f.queries))
  // The cache over a store the test can see: KeyValueStore in memory, on the test's clock.
  const services = storeLayer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.merge(headless))
  return Effect.provide(program, services)
}

/** Waits until no navigation is loading. */
const settle = (router: RouterService<AnyRoute>) =>
  Effect.gen(function* () {
    yield* Effect.sleep("5 millis")
    while (router.snapshot().pending || router.snapshot().screen._tag === "Loading") yield* Effect.sleep("5 millis")
  })

describe("Router over the memory backend", () => {
  it.effect("loads before the URL moves, then commits", () =>
    withRouter("/", (router, memory) =>
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(router.navigate("/items/1"))
        yield* Effect.sleep("5 millis")
        expect(memory.entries()).toEqual(["/"])
        expect(router.snapshot().pending?.href).toBe("/items/1")
        const result = yield* Effect.exit(Fiber.join(fiber))
        expect(Exit.isSuccess(result) && result.value).toEqual({ _tag: "Committed", href: "/items/1" })
        expect(memory.entries()).toEqual(["/", "/items/1"])
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.routeId === "item" && screen.data).toBe("item 1")
      }),
    ),
  )

  it.effect("a failure at the origin leaves the URL and the history as they were, with a typed error", () =>
    withRouter("/", (router, memory, f) =>
      Effect.gen(function* () {
        f.failing.set("item 2", new Missing({ where: "origin" }))
        const exit = yield* Effect.exit(router.navigate("/items/2", { key: "row-2" }))
        expect(memory.entries()).toEqual(["/"])
        expect(Exit.isFailure(exit)).toBe(true)
        const failure = router.snapshot().linkFailure
        expect(failure?.key).toBe("row-2")
        expect(failure?.error._tag === "LoadFailed" && failure.error.error).toBeInstanceOf(Missing)
        expect(router.link(router.snapshot(), "/items/2", "row-2")._tag).toBe("Failed")
        expect(router.snapshot().screen.routeId).toBe("home")
      }),
    ),
  )

  it.effect("a failure at the destination takes the screen", () =>
    withRouter("/", (router, memory, f) =>
      Effect.gen(function* () {
        f.failing.set("item 3", new Missing({ where: "destination" }))
        yield* router.navigate("/items/3")
        expect(memory.entries()).toEqual(["/", "/items/3"])
        const screen = router.snapshot().screen
        expect(screen._tag).toBe("Failed")
        if (screen._tag === "Failed" && screen.routeId === "item") {
          // Narrowed by route: the error is LoadError<Missing>.
          expect(screen.error._tag === "LoadFailed" && screen.error.error.where).toBe("destination")
        }
      }),
    ),
  )

  it.effect("the latest navigation wins, and the one it replaced says so", () =>
    withRouter("/", (router, memory) =>
      Effect.gen(function* () {
        const first = yield* Effect.forkChild(Effect.exit(router.navigate("/items/4")))
        yield* Effect.sleep("2 millis")
        yield* router.navigate("/items/5")
        const replaced = yield* Fiber.join(first)
        expect(Exit.isFailure(replaced) && JSON.stringify(replaced.cause)).toContain("NavigationAborted")
        expect(memory.entries()).toEqual(["/", "/items/5"])
      }),
    ),
  )

  it.effect("two navigations to one address share one load", () =>
    withRouter("/", (router, _memory, f) =>
      Effect.gen(function* () {
        const first = yield* Effect.forkChild(Effect.exit(router.navigate("/items/6")))
        yield* Effect.sleep("2 millis")
        yield* router.navigate("/items/6")
        yield* Fiber.join(first)
        expect(f.loads.filter((label) => label === "item 6")).toHaveLength(1)
      }),
    ),
  )

  it.effect("Back is answered from the cache, and a stale entry is shown and loaded again", () =>
    withRouter("/", (router, _memory, f) =>
      Effect.gen(function* () {
        yield* router.navigate("/items/7")
        yield* router.navigate("/")
        expect(router.snapshot().source).toBe("cache")
        yield* Effect.sleep("60 millis")
        yield* router.back
        yield* Effect.sleep("2 millis")
        expect(router.snapshot().screen.href).toBe("/items/7")
        expect(router.snapshot().source).toBe("stale-cache")
        yield* Effect.sleep("40 millis")
        expect(router.snapshot().source).toBe("network")
        expect(f.loads.filter((label) => label === "item 7")).toHaveLength(2)
      }),
    ),
  )

  it.effect("resources arrive after the commit, each with its own state, and Back finds them in the cache", () =>
    withRouter("/", (router, _memory, f) =>
      Effect.gen(function* () {
        yield* router.navigate("/items/11")
        const drawn = router.snapshot().screen
        expect(drawn._tag === "Ready" && drawn.routeId === "item" && drawn.resources.details).toEqual({
          _tag: "Loading",
        })
        yield* Effect.sleep("60 millis")
        const later = router.snapshot().screen
        expect(later.screenId).toBe(drawn.screenId)
        expect(later._tag === "Ready" && later.routeId === "item" && later.resources.details).toEqual({
          _tag: "Ready",
          value: "details 11",
        })
        yield* router.navigate("/")
        yield* router.back
        yield* Effect.sleep("2 millis")
        const back = router.snapshot().screen
        expect(back._tag === "Ready" && back.routeId === "item" && back.resources.details).toEqual({
          _tag: "Ready",
          value: "details 11",
        })
        expect(f.loads.filter((label) => label === "details 11")).toHaveLength(1)
      }),
    ),
  )

  it.effect("a failed resource fails alone, with a typed error", () =>
    withRouter("/", (router) =>
      Effect.gen(function* () {
        yield* router.navigate("/items/13")
        yield* Effect.sleep("10 millis")
        const screen = router.snapshot().screen
        expect(screen._tag).toBe("Ready")
        if (screen._tag === "Ready" && screen.routeId === "item") {
          const broken = screen.resources.broken
          expect(broken._tag === "Failed" && broken.error._tag === "LoadFailed" && broken.error.error.where).toBe(
            "destination",
          )
        }
      }),
    ),
  )

  it.effect("entered by its address with nothing kept, a page starts on its Loading screen", () =>
    withRouter(
      "/items/21",
      (router) =>
        Effect.gen(function* () {
          expect(router.snapshot().screen._tag).toBe("Loading")
          yield* settle(router)
          const screen = router.snapshot().screen
          expect(screen._tag === "Ready" && screen.data).toBe("item 21")
        }),
      { wait: false },
    ),
  )

  it.effect("after a reload, what the entry kept is drawn at once and loaded again behind it", () =>
    withRouter(
      "/items/20",
      (router, memory) =>
        Effect.gen(function* () {
          const kept = router.snapshot()
          expect(kept.source).toBe("persisted")
          expect(kept.screen._tag === "Ready" && kept.screen.data).toBe("kept 20")
          expect(
            kept.screen._tag === "Ready" && kept.screen.routeId === "item" && kept.screen.resources.details,
          ).toEqual({ _tag: "Ready", value: "kept details" })
          yield* Effect.sleep("80 millis")
          const fresh = router.snapshot()
          expect(fresh.screen.screenId).toBe(kept.screen.screenId)
          expect(fresh.source).toBe("network")
          expect(fresh.screen._tag === "Ready" && fresh.screen.data).toBe("item 20")
          expect(
            fresh.screen._tag === "Ready" && fresh.screen.routeId === "item" && fresh.screen.resources.details,
          ).toEqual({ _tag: "Ready", value: "details 20" })
          // And the entry now keeps what came from the network.
          expect(memory.state()).toMatchObject({
            adeptus: {
              data: { href: "/items/20", key: itemKey(20), value: "item 20" },
              resources: { details: { value: "details 20" } },
            },
          })
        }),
      {
        wait: false,
        activation: "reload",
        state: {
          adeptus: {
            data: { href: "/items/20", key: itemKey(20), version: "", value: "kept 20" },
            resources: { details: { key: DetailsOf.keyOf({ n: 20 }), version: "", value: "kept details" } },
          },
        },
      },
    ),
  )

  it.effect("kept data that no longer decodes is dropped, and the page loads as if nothing were kept", () =>
    withRouter(
      "/items/22",
      (router) =>
        Effect.gen(function* () {
          expect(router.snapshot().screen._tag).toBe("Loading")
          yield* settle(router)
          expect(router.snapshot().source).toBe("network")
        }),
      {
        wait: false,
        activation: "reload",
        state: { adeptus: { data: { href: "/items/22", key: itemKey(22), version: "", value: 42 } } },
      },
    ),
  )

  it.effect("two routes under one key share its value: a change on the child is what Back finds", () =>
    withRouter("/", (router, _memory, f) =>
      Effect.gen(function* () {
        yield* router.navigate("/items/30")
        yield* router.navigate("/items/30/edit")
        // The child found the item in the cache: no second load.
        expect(f.loads.filter((label) => label === "item 30")).toHaveLength(1)
        yield* router.store.update(Store.key(itemKey(30), Schema.String), (data) => `${data} (renamed)`)
        yield* Effect.sleep("10 millis") // changes reach the screens through a PubSub
        const child = router.snapshot().screen
        expect(child._tag === "Ready" && child.data).toBe("item 30 (renamed)")
        yield* router.back
        yield* Effect.sleep("2 millis")
        const parent = router.snapshot().screen
        expect(parent.routeId).toBe("item")
        expect(parent._tag === "Ready" && parent.data).toBe("item 30 (renamed)")
      }),
    ),
  )

  it.effect("a snapshot is drawn stale whatever was written to its key since, and loaded again behind it", () =>
    withRouter(
      "/items/31",
      (router) =>
        Effect.gen(function* () {
          const kept = router.snapshot()
          expect(kept.source).toBe("persisted")
          expect(kept.screen._tag === "Ready" && kept.screen.data).toBe("kept 31")
          yield* Effect.sleep("80 millis")
          const screen = router.snapshot().screen
          expect(screen._tag === "Ready" && screen.data).toBe("item 31")
        }),
      {
        activation: "reload",
        // Version 1 of the key was written after the entry kept its copy: no version is asked.
        before: Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
          Effect.orDie(store.set(`adeptus-v2:0::version:${itemKey(31)}`, "1.abc")),
        ),
        state: { adeptus: { data: { href: "/items/31", key: itemKey(31), value: "kept 31" } } },
      },
    ),
  )

  it.effect("what the cache's store kept is drawn at once and loaded again behind it", () =>
    withRouter(
      "/items/32",
      (router) =>
        Effect.gen(function* () {
          expect(router.snapshot().source).toBe("stored")
          const kept = router.snapshot().screen
          expect(kept._tag === "Ready" && kept.data).toBe("stored 32")
          yield* Effect.sleep("40 millis")
          const fresh = router.snapshot().screen
          expect(fresh._tag === "Ready" && fresh.data).toBe("item 32")
        }),
      {
        wait: false,
        activation: "reload",
        // An earlier document loaded it, over the same store.
        before: Effect.scoped(
          Effect.gen(function* () {
            const earlier = yield* Caches.make
            yield* Effect.orDie(
              earlier.read(itemKey(32), {
                staleMillis: 60_000,
                force: false,
                load: Effect.succeed("stored 32"),
                schema: Schema.String,
              }),
            )
          }).pipe(Effect.provide(Persistence.layerKvs)),
        ),
      },
    ),
  )

  it.effect("an immediate commit moves the URL at once and loads in place", () =>
    withRouter("/", (router, memory) =>
      Effect.gen(function* () {
        yield* router.navigate("/feed")
        expect(memory.entries()).toEqual(["/", "/feed"])
        expect(router.snapshot().screen._tag).toBe("Loading")
        yield* Effect.sleep("30 millis")
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.data).toBe("feed")
      }),
    ),
  )

  it.effect("matching: static segments outrank params, empty segments do not match, bad params are a screen", () =>
    withRouter("/", (router, memory) =>
      Effect.gen(function* () {
        yield* router.navigate("/items/new")
        expect(router.snapshot().screen.routeId).toBe("new-item")
        const unknown = yield* router.navigate("/items//1")
        expect(unknown._tag).toBe("DocumentLoad")
        expect(memory.entries().at(-1)).toBe("/items//1")
        yield* router.back
        yield* router.navigate("/items/abc")
        const screen = router.snapshot().screen
        expect(screen._tag === "Invalid" && screen.error.fields).toEqual(["n"])
      }),
    ),
  )

  it.effect("forScreen work is interrupted when the screen changes", () =>
    withRouter("/", (router) =>
      Effect.gen(function* () {
        let finished = false
        yield* router.forScreen(Effect.sleep("30 millis").pipe(Effect.tap(Effect.sync(() => (finished = true)))))
        yield* router.navigate("/items/9")
        yield* Effect.sleep("40 millis")
        expect(finished).toBe(false)
      }),
    ),
  )

  it.effect("malformed URLs fail in the typed error channel instead of throwing defects", () =>
    withRouter("/", (router) =>
      Effect.gen(function* () {
        const navError = yield* Effect.flip(router.navigate("http://[invalid"))
        expect(navError._tag).toBe("InvalidHref")
        const form = new FormData()
        form.set("intent", "save")
        const submitError = yield* Effect.flip(router.submit("http://[invalid", form))
        expect(submitError._tag).toBe("RouteNotFound")
      }),
    ),
  )
})
