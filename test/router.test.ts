import { Data, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { KeyValueStore, Persistence } from "effect/persistence"
import { Route, Router } from "../src/router"
import { Store, Navigation } from "../src/router/advanced"
import type { AnyRoute, RouterService } from "../src/router"

class Missing extends Data.TaggedError("Missing")<{ readonly where: "origin" | "destination" }> {}

/** Routes whose loads are counted and can be told to fail. */
function fixture() {
  const loads: Array<string> = []
  const failing = new Map<string, Missing>()
  const slow = (label: string) =>
    Effect.gen(function*() {
      loads.push(label)
      yield* Effect.sleep("20 millis")
      const failure = failing.get(label)
      if (failure) return yield* failure
      return label
    })
  const home = Route.define("/", { id: "home", load: () => slow("home"), staleTime: "1 minute" })
  const item = Route.define("/items/:n", {
    id: "item",
    params: Schema.Struct({ n: Schema.FiniteFromString }),
    key: ({ params }) => `item:${params.n}`,
    load: ({ params }) => slow(`item ${params.n}`),
    resources: ({ params }) => ({
      // Slower than the item itself: the screen is drawn without it.
      details: Effect.as(Effect.sleep("40 millis"), `details ${params.n}`).pipe(Effect.tap(Effect.sync(() => loads.push(`details ${params.n}`)))),
      broken: params.n === 13 ? Effect.fail(new Missing({ where: "destination" })) : Effect.succeed("ok"),
    }),
    visit: Schema.Struct({ open: Schema.Boolean }),
    persist: { data: Schema.String, resources: { details: Schema.String } },
    onLoadError: (error) => error.where,
    staleTime: "50 millis",
  })
  const feed = Route.define("/feed", { id: "feed", load: () => slow("feed"), commit: "immediate" })
  // A child of the item, showing the same item under the same key.
  const itemEdit = Route.define("/items/:n/edit", {
    id: "item-edit",
    params: Schema.Struct({ n: Schema.FiniteFromString }),
    key: ({ params }) => `item:${params.n}`,
    load: ({ params }) => slow(`item ${params.n}`),
  })
  const fresh = Route.define("/items/new", { id: "new-item", load: () => slow("new") })
  return { loads, failing, routes: [home, item, fresh, feed, itemEdit] as const }
}

type Fixture = ReturnType<typeof fixture>
type R = Fixture["routes"][number]
type Memory = Effect.Success<ReturnType<typeof Navigation.makeMemory>>

async function withRouter<A>(
  start: string,
  body: (router: RouterService<R>, memory: Memory, f: Fixture) => Effect.Effect<A, unknown>,
  entry: {
    readonly state?: unknown
    readonly activation?: "reload" | "push"
    readonly wait?: boolean
    /** Runs against the data cache before the router starts, as an earlier document would have. */
    readonly before?: Effect.Effect<void, never, Store.Store | KeyValueStore.KeyValueStore>
  } = {},
) {
  const f = fixture()
  const program = Effect.gen(function*() {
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
  })
  // The cache over a store the test can see: KeyValueStore in memory, on the test's clock.
  const services = Store.layer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.provideMerge(TestClock.layer()))
  return Effect.runPromise(Effect.scoped(Effect.provide(program, services)) as Effect.Effect<A, unknown, never>)
}

/** Waits until no navigation is loading. */
const settle = (router: RouterService<AnyRoute>) =>
  Effect.gen(function*() {
    yield* Effect.sleep("5 millis")
    while (router.snapshot().pending || router.snapshot().screen._tag === "Loading") yield* Effect.sleep("5 millis")
  })

describe("Router over the memory backend", () => {
  it("loads before the URL moves, then commits", () =>
    withRouter("/", (router, memory) =>
      Effect.gen(function*() {
        const fiber = yield* Effect.forkChild(router.navigate("/items/1"))
        yield* Effect.sleep("5 millis")
        expect(memory.entries()).toEqual(["/"])
        expect(router.snapshot().pending?.href).toBe("/items/1")
        const result = yield* Effect.exit(Fiber.join(fiber))
        expect(Exit.isSuccess(result) && result.value).toEqual({ _tag: "Committed", href: "/items/1" })
        expect(memory.entries()).toEqual(["/", "/items/1"])
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.routeId === "item" && screen.data).toBe("item 1")
      })))

  it("a failure at the origin leaves the URL and the history as they were, with a typed error", () =>
    withRouter("/", (router, memory, f) =>
      Effect.gen(function*() {
        f.failing.set("item 2", new Missing({ where: "origin" }))
        const exit = yield* Effect.exit(router.navigate("/items/2", { key: "row-2" }))
        expect(memory.entries()).toEqual(["/"])
        expect(Exit.isFailure(exit)).toBe(true)
        const failure = router.snapshot().linkFailure
        expect(failure?.key).toBe("row-2")
        expect(failure?.error._tag === "LoadFailed" && failure.error.error).toBeInstanceOf(Missing)
        expect(router.link(router.snapshot(), "/items/2", "row-2").status).toBe("error")
        expect(router.snapshot().screen.routeId).toBe("home")
      })))

  it("a failure at the destination takes the screen", () =>
    withRouter("/", (router, memory, f) =>
      Effect.gen(function*() {
        f.failing.set("item 3", new Missing({ where: "destination" }))
        yield* router.navigate("/items/3")
        expect(memory.entries()).toEqual(["/", "/items/3"])
        const screen = router.snapshot().screen
        expect(screen._tag).toBe("Failed")
        if (screen._tag === "Failed" && screen.routeId === "item") {
          // Narrowed by route: the error is LoadError<Missing>.
          expect(screen.error._tag === "LoadFailed" && screen.error.error.where).toBe("destination")
        }
      })))

  it("the latest navigation wins, and the one it replaced says so", () =>
    withRouter("/", (router, memory) =>
      Effect.gen(function*() {
        const first = yield* Effect.forkChild(Effect.exit(router.navigate("/items/4")))
        yield* Effect.sleep("2 millis")
        yield* router.navigate("/items/5")
        const replaced = yield* Fiber.join(first)
        expect(Exit.isFailure(replaced) && JSON.stringify(replaced.cause)).toContain("NavigationAborted")
        expect(memory.entries()).toEqual(["/", "/items/5"])
      })))

  it("two navigations to one address share one load", () =>
    withRouter("/", (router, _memory, f) =>
      Effect.gen(function*() {
        const first = yield* Effect.forkChild(Effect.exit(router.navigate("/items/6")))
        yield* Effect.sleep("2 millis")
        yield* router.navigate("/items/6")
        yield* Fiber.join(first)
        expect(f.loads.filter((label) => label === "item 6")).toHaveLength(1)
      })))

  it("Back is answered from the cache, and a stale entry is shown and loaded again", () =>
    withRouter("/", (router, _memory, f) =>
      Effect.gen(function*() {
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
      })))

  it("a reload loads again, and keeps only the visit, decoded with the route's schema", () =>
    withRouter("/", (router, memory, f) =>
      Effect.gen(function*() {
        const [, item] = f.routes
        yield* router.navigate("/items/8")
        yield* router.setVisit(item, { open: true })
        expect(memory.state()).toEqual({ "effect-router": { visit: { open: true } } })
        yield* router.reload
        yield* settle(router)
        expect(f.loads.filter((label) => label === "item 8")).toHaveLength(2)
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.routeId === "item" && screen.visit).toEqual({ open: true })
      })))

  it("a visit that no longer fits its schema is dropped", () =>
    withRouter("/", (router, memory) =>
      Effect.gen(function*() {
        yield* router.navigate("/items/10")
        memory.setState({ "effect-router": { visit: { open: "yes" } } })
        yield* router.reload
        yield* settle(router)
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.visit).toBe(null)
      })))

  it("resources arrive after the commit, each with its own state, and Back finds them in the cache", () =>
    withRouter("/", (router, _memory, f) =>
      Effect.gen(function*() {
        yield* router.navigate("/items/11")
        const drawn = router.snapshot().screen
        expect(drawn._tag === "Ready" && drawn.routeId === "item" && drawn.resources.details).toEqual({ _tag: "Loading" })
        yield* Effect.sleep("60 millis")
        const later = router.snapshot().screen
        expect(later.screenId).toBe(drawn.screenId)
        expect(later._tag === "Ready" && later.routeId === "item" && later.resources.details).toEqual({ _tag: "Ready", value: "details 11" })
        yield* router.navigate("/")
        yield* router.back
        yield* Effect.sleep("2 millis")
        const back = router.snapshot().screen
        expect(back._tag === "Ready" && back.routeId === "item" && back.resources.details).toEqual({ _tag: "Ready", value: "details 11" })
        expect(f.loads.filter((label) => label === "details 11")).toHaveLength(1)
      })))

  it("a failed resource fails alone, with a typed error", () =>
    withRouter("/", (router) =>
      Effect.gen(function*() {
        yield* router.navigate("/items/13")
        yield* Effect.sleep("10 millis")
        const screen = router.snapshot().screen
        expect(screen._tag).toBe("Ready")
        if (screen._tag === "Ready" && screen.routeId === "item") {
          const broken = screen.resources.broken
          expect(broken._tag === "Failed" && broken.error._tag === "LoadFailed" && broken.error.error.where).toBe("destination")
        }
      })))

  it("entered by its address with nothing kept, a page starts on its Loading screen", () =>
    withRouter("/items/21", (router) =>
      Effect.gen(function*() {
        expect(router.snapshot().screen._tag).toBe("Loading")
        yield* settle(router)
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.data).toBe("item 21")
      }), { wait: false }))

  it("after a reload, what the entry kept is drawn at once and loaded again behind it", () =>
    withRouter("/items/20", (router, memory) =>
      Effect.gen(function*() {
        const kept = router.snapshot()
        expect(kept.source).toBe("persisted")
        expect(kept.screen._tag === "Ready" && kept.screen.data).toBe("kept 20")
        expect(kept.screen._tag === "Ready" && kept.screen.routeId === "item" && kept.screen.resources.details)
          .toEqual({ _tag: "Ready", value: "kept details" })
        yield* Effect.sleep("80 millis")
        const fresh = router.snapshot()
        expect(fresh.screen.screenId).toBe(kept.screen.screenId)
        expect(fresh.source).toBe("network")
        expect(fresh.screen._tag === "Ready" && fresh.screen.data).toBe("item 20")
        expect(fresh.screen._tag === "Ready" && fresh.screen.routeId === "item" && fresh.screen.resources.details)
          .toEqual({ _tag: "Ready", value: "details 20" })
        // And the entry now keeps what came from the network.
        expect(memory.state()).toMatchObject({
          "effect-router": {
            data: { href: "/items/20", key: "item:20", value: "item 20" },
            resources: { details: { value: "details 20" } },
          },
        })
      }), {
      wait: false,
      activation: "reload",
      state: {
        "effect-router": {
          data: { href: "/items/20", key: "item:20", version: "", value: "kept 20" },
          resources: { details: { version: "", value: "kept details" } },
        },
      },
    }))

  it("kept data that no longer decodes is dropped, and the page loads as if nothing were kept", () =>
    withRouter("/items/22", (router) =>
      Effect.gen(function*() {
        expect(router.snapshot().screen._tag).toBe("Loading")
        yield* settle(router)
        expect(router.snapshot().source).toBe("network")
      }), { wait: false, activation: "reload", state: { "effect-router": { data: { href: "/items/22", key: "item:22", version: "", value: 42 } } } }))

  it("two routes under one key share its value: a change on the child is what Back finds", () =>
    withRouter("/", (router, _memory, f) =>
      Effect.gen(function*() {
        yield* router.navigate("/items/30")
        yield* router.navigate("/items/30/edit")
        // The child found the item in the cache: no second load.
        expect(f.loads.filter((label) => label === "item 30")).toHaveLength(1)
        yield* router.store.update(Store.key<string>("item:30"), (data) => `${data} (renamed)`)
        yield* Effect.sleep("10 millis") // changes reach the screens through a PubSub
        const child = router.snapshot().screen
        expect(child._tag === "Ready" && child.data).toBe("item 30 (renamed)")
        yield* router.back
        yield* Effect.sleep("2 millis")
        const parent = router.snapshot().screen
        expect(parent.routeId).toBe("item")
        expect(parent._tag === "Ready" && parent.data).toBe("item 30 (renamed)")
      })))

  it("a snapshot older than what was written to its key since is dropped", () =>
    withRouter("/items/31", (router) =>
      Effect.gen(function*() {
        yield* settle(router)
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.data).not.toBe("kept 31")
      }), {
      wait: false,
      activation: "reload",
      // Version 1 of the key was written after the entry kept version 0.
      before: Effect.flatMap(KeyValueStore.KeyValueStore, (store) => Effect.orDie(store.set("effect-router:version:item:31", "1.abc"))),
      state: { "effect-router": { data: { href: "/items/31", key: "item:31", version: "", value: "kept 31" } } },
    }))

  it("what the cache's store kept is drawn at once and loaded again behind it", () =>
    withRouter("/items/32", (router) =>
      Effect.gen(function*() {
        expect(router.snapshot().source).toBe("stored")
        const kept = router.snapshot().screen
        expect(kept._tag === "Ready" && kept.data).toBe("stored 32")
        yield* Effect.sleep("40 millis")
        const fresh = router.snapshot().screen
        expect(fresh._tag === "Ready" && fresh.data).toBe("item 32")
      }), {
      wait: false,
      activation: "reload",
      // An earlier document loaded it, over the same store.
      before: Effect.scoped(
        Effect.gen(function*() {
          const earlier = yield* Store.make
          yield* Effect.orDie(earlier.read("item:32", {
            staleMillis: 60_000,
            force: false,
            load: Effect.succeed("stored 32"),
            schema: Schema.String,
          }))
        }).pipe(Effect.provide(Persistence.layerKvs)),
      ),
    }))

  it("an immediate commit moves the URL at once and loads in place", () =>
    withRouter("/", (router, memory) =>
      Effect.gen(function*() {
        yield* router.navigate("/feed")
        expect(memory.entries()).toEqual(["/", "/feed"])
        expect(router.snapshot().screen._tag).toBe("Loading")
        yield* Effect.sleep("30 millis")
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.data).toBe("feed")
      })))

  it("matching: static segments outrank params, empty segments do not match, bad params are a screen", () =>
    withRouter("/", (router, memory) =>
      Effect.gen(function*() {
        yield* router.navigate("/items/new")
        expect(router.snapshot().screen.routeId).toBe("new-item")
        const unknown = yield* router.navigate("/items//1")
        expect(unknown._tag).toBe("DocumentLoad")
        expect(memory.entries().at(-1)).toBe("/items//1")
        yield* router.back
        yield* router.navigate("/items/abc")
        const screen = router.snapshot().screen
        expect(screen._tag === "Invalid" && screen.error.fields).toEqual(["n"])
      })))

  it("forScreen work is interrupted when the screen changes", () =>
    withRouter("/", (router) =>
      Effect.gen(function*() {
        let finished = false
        yield* router.forScreen(Effect.sleep("30 millis").pipe(Effect.tap(Effect.sync(() => (finished = true)))))
        yield* router.navigate("/items/9")
        yield* Effect.sleep("40 millis")
        expect(finished).toBe(false)
      })))
})
