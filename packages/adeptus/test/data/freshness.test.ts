import { Effect, Fiber, Layer, Option } from "effect"
import { TestClock } from "effect/testing"
import { KeyValueStore } from "effect/persistence"
import { describe, expect, it } from "@effect/vitest"
import { Route, Router } from "../../src"
import { Freshness } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { AnyRoute, RouterService } from "../../src"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

const headers = (cacheControl: string, age?: string) => {
  const result = new Headers({ "cache-control": cacheControl })
  if (age) result.set("age", age)
  return result
}

/** What the headers say of the response's timing; undefined when they say nothing. */
const timing = (given: Headers) => Option.getOrUndefined(Freshness.fromHeaders(given))

describe("Freshness.fromHeaders", () => {
  // The grammar of RFC 9111 §1.2.2 and §5.2.
  it("reads delta-seconds as digits only: 1e3, a sign or a point is no age", () => {
    expect(timing(headers("max-age=1e3"))).toBeUndefined()
    expect(timing(headers("max-age=+5"))).toBeUndefined()
    expect(timing(headers("max-age=5.5"))).toBeUndefined()
    expect(timing(headers("max-age=60", "1e3"))).toEqual({ freshFor: 60_000, staleFor: 0, keep: true })
  })

  it("keeps a comma inside a quoted string as part of its value", () => {
    expect(timing(headers('x-note="tag,max-age=600", private'))).toBeUndefined()
    expect(timing(headers('x-note="a \\"q\\", max-age=9", max-age=60'))).toEqual({
      freshFor: 60_000,
      staleFor: 0,
      keep: true,
    })
  })

  it("accepts a quoted argument, skips a malformed directive, and takes the first of two", () => {
    expect(timing(headers('max-age="60"'))?.freshFor).toBe(60_000)
    expect(timing(headers("max age=5, max-age=60"))?.freshFor).toBe(60_000)
    expect(timing(headers("max-age=60, max-age=5"))?.freshFor).toBe(60_000)
    expect(timing(headers("MAX-AGE=60"))?.freshFor).toBe(60_000)
  })

  it("reads a qualified no-cache as no-cache, and a delta past 2^31 as 2^31", () => {
    expect(timing(headers('max-age=60, no-cache="Set-Cookie"'))).toEqual({
      freshFor: 0,
      staleFor: Number.POSITIVE_INFINITY,
      keep: true,
    })
    expect(timing(headers("max-age=99999999999999999999"))?.freshFor).toBe(2147483648 * 1000)
  })

  it("reads max-age, stale-while-revalidate and Age", () => {
    expect(timing(headers("max-age=60, stale-while-revalidate=300"))).toEqual({
      freshFor: 60_000,
      staleFor: 300_000,
      keep: true,
    })
    expect(timing(headers("public, max-age=60", "45"))).toEqual({ freshFor: 15_000, staleFor: 0, keep: true })
  })
  it("no-cache is stale at once and drawn while it is validated, no-store is kept by nobody, must-revalidate has no stale window", () => {
    expect(timing(headers("no-cache, stale-while-revalidate=30"))).toEqual({
      freshFor: 0,
      staleFor: Number.POSITIVE_INFINITY,
      keep: true,
    })
    expect(timing(headers("no-cache, must-revalidate"))?.staleFor).toBe(0)
    expect(timing(headers("no-store"))?.keep).toBe(false)
    expect(timing(headers("max-age=10, must-revalidate, stale-while-revalidate=99"))?.staleFor).toBe(0)
  })
  it("says nothing when the response says nothing of its timing", () => {
    expect(timing(new Headers())).toBeUndefined()
    expect(timing(headers("private"))).toBeUndefined()
  })
})

describe("a route with freshness: http", () => {
  const fetchFeed = Effect.fnUntraced(function* (router: RouterService<AnyRoute>) {
    const navigation = yield* Effect.forkChild(Effect.orDie(router.navigate("/feed")))
    yield* TestClock.adjust("10 millis")
    yield* Fiber.join(navigation)
  })

  const onFeed = <A>(
    cacheControl: string,
    body: (router: RouterService<AnyRoute>, modes: Array<string>) => Effect.Effect<A>,
  ) => {
    const modes: Array<string> = []
    const feed = Route.define({
      id: "feed",
      load: {
        freshness: "http",
        staleTime: "1 hour",
        run: ({ cache, respond }) =>
          Effect.sync(() => {
            modes.push(cache ?? "default")
            respond?.(headers(cacheControl))
            return modes.length
          }).pipe(Effect.delay("10 millis")),
      },
    })
    const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
    const program = Effect.gen(function* () {
      const memory = yield* Navigation.makeMemory("https://app.test/")
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: home },
          { path: "/feed", route: feed },
        ]),
      }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
      yield* TestClock.adjust("20 millis")
      return yield* body(router, modes)
    })
    const services = storeLayer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.merge(headless))
    return Effect.provide(program, services)
  }

  it.effect("goes by the response's headers, not staleTime, and revalidates with cache: no-cache", () =>
    onFeed("max-age=0, stale-while-revalidate=60", (router, modes) =>
      Effect.gen(function* () {
        yield* fetchFeed(router)
        yield* Effect.orDie(router.navigate("/"))
        yield* TestClock.adjust("5 millis")
        yield* Effect.orDie(router.navigate("/feed"))
        // Stale by its headers (max-age=0), though staleTime says an hour: drawn, and loaded again.
        expect(router.snapshot().source).toBe("stale-cache")
        yield* TestClock.adjust("10 millis")
        expect(router.snapshot().source).toBe("network")
        expect(modes).toEqual(["default", "no-cache"])
      }),
    ),
  )

  it.effect("past its stale-while-revalidate window it is not drawn: the navigation waits for the network", () =>
    onFeed("max-age=0", (router, modes) =>
      Effect.gen(function* () {
        yield* fetchFeed(router)
        yield* Effect.orDie(router.navigate("/"))
        yield* TestClock.adjust("5 millis")
        yield* fetchFeed(router)
        expect(router.snapshot().source).toBe("network")
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.data).toBe(2)
        // A load of data memory has held is a revalidation, even past its window.
        expect(modes).toEqual(["default", "no-cache"])
      }),
    ),
  )
})
