import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { describe, expect, it } from "vitest"
import { DataCache, Freshness, NavigationBackend, Route, Router } from "../src/router"
import type { AnyRoute, RouterService } from "../src/router"

const headers = (cacheControl: string, age?: string) => {
  const result = new Headers({ "cache-control": cacheControl })
  if (age) result.set("age", age)
  return result
}

describe("Freshness.fromHeaders", () => {
  it("reads max-age, stale-while-revalidate and Age", () => {
    expect(Freshness.fromHeaders(headers("max-age=60, stale-while-revalidate=300"))).toEqual({
      freshFor: 60_000,
      staleFor: 300_000,
      keep: true,
    })
    expect(Freshness.fromHeaders(headers("public, max-age=60", "45"))).toEqual({ freshFor: 15_000, staleFor: 0, keep: true })
  })
  it("no-cache is stale at once, no-store is kept by nobody, must-revalidate has no stale window", () => {
    expect(Freshness.fromHeaders(headers("no-cache, stale-while-revalidate=30"))).toEqual({ freshFor: 0, staleFor: 0, keep: true })
    expect(Freshness.fromHeaders(headers("no-store"))?.keep).toBe(false)
    expect(Freshness.fromHeaders(headers("max-age=10, must-revalidate, stale-while-revalidate=99"))?.staleFor).toBe(0)
  })
  it("says nothing when the response says nothing of its timing", () => {
    expect(Freshness.fromHeaders(new Headers())).toBeUndefined()
    expect(Freshness.fromHeaders(headers("private"))).toBeUndefined()
  })
})

describe("a route with freshness: http", () => {
  const run = <A>(cacheControl: string, body: (router: RouterService<AnyRoute>, modes: Array<string>) => Effect.Effect<A>) => {
    const modes: Array<string> = []
    const feed = Route.define("/feed", {
      id: "feed",
      freshness: "http",
      staleTime: "1 hour",
      load: ({ cache, respond }) =>
        Effect.sync(() => {
          modes.push(cache ?? "default")
          respond?.(headers(cacheControl))
          return modes.length
        }).pipe(Effect.delay("10 millis")),
    })
    const home = Route.define("/", { id: "home", load: () => Effect.succeed("home") })
    const program = Effect.gen(function*() {
      const memory = yield* NavigationBackend.makeMemory("https://app.test/")
      const router = yield* Router.make({ routes: [home, feed] }).pipe(
        Effect.provide(Layer.succeed(NavigationBackend.NavigationBackend, memory.backend)),
      )
      yield* Effect.sleep("20 millis")
      return yield* body(router, modes)
    })
    const services = DataCache.layer.pipe(Layer.provideMerge(KeyValueStore.layerMemory))
    return Effect.runPromise(Effect.scoped(Effect.provide(program, services)) as Effect.Effect<A, never, never>)
  }

  it("goes by the response's headers, not staleTime, and revalidates with cache: no-cache", () =>
    run("max-age=0, stale-while-revalidate=60", (router, modes) =>
      Effect.gen(function*() {
        yield* Effect.orDie(router.navigate("/feed"))
        yield* Effect.orDie(router.navigate("/"))
        yield* Effect.sleep("5 millis")
        yield* Effect.orDie(router.navigate("/feed"))
        // Stale by its headers (max-age=0), though staleTime says an hour: drawn, and loaded again.
        expect(router.snapshot().source).toBe("stale-cache")
        yield* Effect.sleep("30 millis")
        expect(router.snapshot().source).toBe("network")
        expect(modes).toEqual(["default", "no-cache"])
      })))

  it("past its stale-while-revalidate window it is not drawn: the navigation waits for the network", () =>
    run("max-age=0", (router, modes) =>
      Effect.gen(function*() {
        yield* Effect.orDie(router.navigate("/feed"))
        yield* Effect.orDie(router.navigate("/"))
        yield* Effect.sleep("5 millis")
        yield* Effect.orDie(router.navigate("/feed"))
        expect(router.snapshot().source).toBe("network")
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.data).toBe(2)
        // A load of data memory has held is a revalidation, even past its window.
        expect(modes).toEqual(["default", "no-cache"])
      })))
})
