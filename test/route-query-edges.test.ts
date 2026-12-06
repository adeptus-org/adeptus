// Cases a review of Route.query found: each failed before its fix.
import { Context, Effect, Exit, Fiber, Layer, Schema } from "effect"
import type { Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { Query } from "effect/ui"
import { describe, expect, it } from "vitest"
import { Route, Router } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"
import type { AnyRoute, RouterService } from "../src/router"

/** The server: one count, what it was asked, and which changes it accepts. */
class Server extends Context.Service<Server, {
  count: number
  readonly fetches: Array<string>
  /** Whether a change is applied (false: accepted, and nothing changes). */
  applies: boolean
  readonly refusals: Array<boolean>
}>()("test/edges/Server") {
  static readonly layer = Layer.sync(Server, () => ({ count: 0, fetches: [], applies: true, refusals: [] }))
}

class Count extends Query.Service<Count>()("test/edges/Count", {
  // A filter of any fields: their order is the caller's.
  args: { filter: Schema.Record(Schema.String, Schema.String) },
  success: Schema.Number,
  staleTime: "20 seconds",
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const server = yield* Server
    return ({ filter }) =>
      Effect.gen(function*() {
        server.fetches.push(Object.values(filter).sort().join(""))
        yield* Effect.sleep("10 millis")
        return server.count
      })
  }))
}

const increment = Effect.gen(function*() {
  const server = yield* Server
  yield* Effect.sleep("30 millis")
  // Each run takes its own answer, in the order they were sent: true refuses it.
  if (server.refusals.shift()) return yield* Effect.fail("refused")
  if (server.applies) server.count += 1
  return server.count
})

const counter = Route.define("/count", {
  id: "counter",
  query: () => Route.query(Count, { filter: { a: "x", b: "y" } }),
  actions: ({ action }) => ({
    add: action({ optimistic: ({ data }) => data + 1, run: () => increment }),
  }),
})
// The same entry, its arguments given in another order.
const reordered = Route.define("/again", {
  id: "reordered",
  query: () => Route.query(Count, { filter: { b: "y", a: "x" } }),
})
const routes = [counter, reordered] as const

const settle = (router: RouterService<AnyRoute>) =>
  Effect.gen(function*() {
    yield* Effect.sleep("5 millis")
    while (router.snapshot().pending || router.snapshot().screen._tag === "Loading") yield* Effect.sleep("5 millis")
  })

const shown = (router: RouterService<AnyRoute>) => {
  const screen = router.snapshot().screen
  return screen._tag === "Ready" ? screen.data : null
}

const run = <A>(body: (router: RouterService<typeof counter | typeof reordered>) => Effect.Effect<A, unknown, Scope.Scope | Server>) =>
  Effect.runPromise(
    Effect.gen(function*() {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      const memory = yield* Navigation.makeMemory("https://app.test/count")
      const cache = yield* Layer.build(Layer.provideMerge(Count.layer, Query.layer()))
      const router = yield* Router.make({ routes }).pipe(
        Effect.provide(cache),
        Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      )
      yield* settle(router)
      return yield* body(router)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(Store.layer, Server.layer).pipe(
        Layer.provideMerge(KeyValueStore.layerMemory),
        Layer.provideMerge(TestClock.layer()),
      )),
    ) as Effect.Effect<A, unknown, never>,
  )

describe("Route.query: what a review found", () => {
  it("a change the server accepts without changing the value is let go when the refetch says so", () =>
    run((router) =>
      Effect.gen(function*() {
        const server = yield* Server
        server.applies = false
        expect(shown(router)).toBe(0)
        const acting = yield* Effect.forkChild(router.act(counter, "add", "/count"))
        yield* Effect.sleep("5 millis")
        expect(shown(router)).toBe(1)
        yield* Fiber.join(acting)
        // The refetch after the change answers 0, the same value as before: it still confirms.
        yield* Effect.sleep("40 millis")
        expect(server.fetches.length).toBe(2)
        expect(shown(router)).toBe(0)
      })))

  it("two changes at once, the first refused: the second stays, counted once, and the server's word ends it", () =>
    run((router) =>
      Effect.gen(function*() {
        const server = yield* Server
        server.refusals.push(true, false)
        const first = yield* Effect.forkChild(Effect.exit(router.act(counter, "add", "/count")))
        yield* Effect.sleep("5 millis")
        const second = yield* Effect.forkChild(router.act(counter, "add", "/count"))
        yield* Effect.sleep("5 millis")
        expect(shown(router)).toBe(2)
        expect(Exit.isFailure(yield* Fiber.join(first))).toBe(true)
        // Only the first is taken back.
        expect(shown(router)).toBe(1)
        yield* Fiber.join(second)
        yield* Effect.sleep("40 millis")
        expect(server.count).toBe(1)
        expect(shown(router)).toBe(1)
      })))

  it("arguments given in another order are one entry: one fetch, one key, one overlay", () =>
    run((router) =>
      Effect.gen(function*() {
        const server = yield* Server
        const first = router.snapshot().screen
        const acting = yield* Effect.forkChild(router.act(counter, "add", "/count"))
        yield* Effect.sleep("5 millis")
        yield* router.navigate("/again")
        const again = router.snapshot().screen
        expect(server.fetches).toEqual(["xy"])
        expect(again._tag === "Ready" && first._tag === "Ready" && again.key === first.key).toBe(true)
        // The change under way shows here too: it is laid over the same entry.
        expect(shown(router)).toBe(1)
        yield* Fiber.join(acting)
      })))

  // Pending (NOTES.md, "Cache de Query por sesión"): the query's cache is the app's
  // for as long as the router lives, whoever is signed in. An entry fetched for
  // one user is fresh for the next one, until it goes stale or is invalidated. The
  // test says what should happen, and fails today: it passes once the cache, its
  // overlays and what the router follows rotate with the identity.
  it.fails("another user signed in on the same tab does not see the entry fetched for the first", () =>
    Effect.runPromise(
      Effect.gen(function*() {
        yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
        const session = { user: "alice" }
        class Mine extends Query.Service<Mine>()("test/edges/Mine", { success: Schema.String, staleTime: "1 minute" }) {
          // Reads who is signed in as it fetches: nothing in its arguments says who.
          static readonly layer = this.toLayer(() => Effect.sync(() => `inbox of ${session.user}`))
        }
        const inbox = Route.define("/inbox", { id: "inbox", query: () => Route.query(Mine, {}) })
        const home = Route.define("/", { id: "home", load: () => Effect.succeed("home") })
        const memory = yield* Navigation.makeMemory("https://app.test/inbox")
        const cache = yield* Layer.build(Layer.provideMerge(Mine.layer, Query.layer()))
        const router = yield* Router.make({ routes: [inbox, home] }).pipe(
          Effect.provide(cache),
          Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
        )
        yield* settle(router)
        expect(shown(router)).toBe("inbox of alice")
        yield* router.navigate("/")
        session.user = "bob"
        yield* router.navigate("/inbox")
        expect(shown(router)).toBe("inbox of bob")
      }).pipe(Effect.scoped, Effect.provide(Store.layerMemory), Effect.provide(TestClock.layer())),
    ))
})
