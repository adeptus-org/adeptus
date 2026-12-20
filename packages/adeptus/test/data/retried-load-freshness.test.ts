// A load whose key is made old in flight is made again by the store. Each attempt is
// timed by its own response: what the one that was dropped said of its timing is not
// the next one's. The same however the entry is read: a query's `get`, a route's
// resource, a route whose data is the query, and a route's own load over HTTP.
import { Deferred, Effect, Fiber, Layer, Option, Schema } from "effect"
import type { Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { AnyRoute, RouteTree } from "../../src"
import { lifetimeOf } from "../support/lifetime"
import { layerMemory } from "../support/defaults"
import { headless, type Drawing } from "../support/headless"

/** What the first answer says, and the attempt that said it is dropped. */
const AN_HOUR = "max-age=3600"

/**
 * A source over HTTP. Its first answer says "fresh for an hour" and waits to be let
 * go, so the test can make its key old meanwhile; every later answer says `later` of
 * its timing, or nothing. With `lateWord`, the first attempt says its hour once more
 * while the second runs: after it was dropped.
 */
const sourceOf = (later: Option.Option<string>, lateWord: boolean) =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>()
    const proceed = yield* Deferred.make<void>()
    const attempts = { count: 0 }
    const dropped: Array<(response: Headers) => void> = []
    const first = (respond: (response: Headers) => void) =>
      Effect.gen(function* () {
        dropped.push(respond)
        respond(new Headers({ "cache-control": AN_HOUR }))
        yield* Deferred.succeed(started, undefined)
        yield* Deferred.await(proceed)
        return "answer 1"
      })
    const next = (respond: (response: Headers) => void) =>
      Effect.sync(() => {
        if (Option.isSome(later)) respond(new Headers({ "cache-control": later.value }))
        for (const late of dropped.filter(() => lateWord)) late(new Headers({ "cache-control": AN_HOUR }))
        return `answer ${attempts.count}`
      })
    const answer = (respond: (response: Headers) => void) =>
      Effect.suspend(() => {
        attempts.count++
        return attempts.count === 1 ? first(respond) : next(respond)
      })
    return { started, proceed, attempts, answer }
  })
type Source = Effect.Success<ReturnType<typeof sourceOf>>

/** The source as a query that goes by HTTP and has no time of its own. */
const feedOf = (source: Source, name: string) => {
  class Feed extends Query.Service<Feed>()(`test/retried/${name}`, { success: Schema.String, freshness: "http" }) {
    static readonly layer = this.toLayer((_, { respond }) => source.answer(respond))
  }
  return Feed
}

/** One way to read the source's entry: the entry's key, the read that loads it, and
 * how long the entry is fresh when its response says nothing. */
interface Entry {
  readonly key: string
  readonly read: Effect.Effect<unknown, unknown, Store.Store | Store.Ports>
  readonly unsaid: number
}

const routerOf = <Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute, E>(
  routes: RouteTree<Rt, Services, Reads, Layouts>,
  services: Layer.Layer<Services, E>,
) =>
  Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      Effect.provide(yield* Layer.build(services)),
    )
    yield* router.firstScreen
    return router
  })

const home = Route.define({ id: "home", load: () => Effect.succeed("home") })

const entries: Readonly<
  Record<
    string,
    (
      source: Source,
    ) => Effect.Effect<Entry, unknown, Store.Store | Store.Ports | Session.SessionIdentity | Drawing | Scope.Scope>
  >
> = {
  "a query's `get`": (source) =>
    Effect.gen(function* () {
      const Feed = feedOf(source, "get")
      const services = yield* Layer.build(Feed.layer)
      return { key: yield* Feed.keyOfEffect({}), read: Effect.provide(Feed.get({}), services), unsaid: 0 }
    }),
  "a route's resource": (source) =>
    Effect.gen(function* () {
      const Feed = feedOf(source, "resource")
      const page = Route.define({
        id: "page",
        load: () => Effect.succeed("page"),
        resources: () => ({ feed: Route.query(Feed, {}) }),
      })
      const router = yield* routerOf(
        Route.tree([
          { path: "/", route: home },
          { path: "/page", route: page },
        ]),
        Feed.layer,
      )
      return { key: yield* Feed.keyOfEffect({}), read: router.navigate("/page"), unsaid: 0 }
    }),
  "a route whose data is the query": (source) =>
    Effect.gen(function* () {
      const Feed = feedOf(source, "route-data")
      const page = Route.define({ id: "page", query: () => Route.query(Feed, {}) })
      const router = yield* routerOf(
        Route.tree([
          { path: "/", route: home },
          { path: "/page", route: page },
        ]),
        Feed.layer,
      )
      return { key: yield* Feed.keyOfEffect({}), read: router.navigate("/page"), unsaid: 0 }
    }),
  "a route's own load over HTTP": (source) =>
    Effect.gen(function* () {
      const page = Route.define({
        id: "page",
        load: {
          key: () => "own-feed",
          freshness: "http",
          staleTime: "5 seconds",
          run: ({ respond }) => source.answer((response) => respond?.(response)),
        },
      })
      const router = yield* routerOf(
        Route.tree([
          { path: "/", route: home },
          { path: "/page", route: page },
        ]),
        Layer.empty,
      )
      return { key: "own-feed", read: router.navigate("/page"), unsaid: 5_000 }
    }),
}

/** The entry's first load is made old in flight, and the store makes it again: how
 * long the entry is then fresh, once the second answer is the one it holds. */
const freshAfterRetry = (
  entry: (
    source: Source,
  ) => Effect.Effect<Entry, unknown, Store.Store | Store.Ports | Session.SessionIdentity | Drawing | Scope.Scope>,
  later: Option.Option<string>,
  lateWord = false,
) =>
  Effect.gen(function* () {
    const store = yield* Store.Store
    const source = yield* sourceOf(later, lateWord)
    const { key, read, unsaid } = yield* entry(source)
    const reading = yield* Effect.forkChild(read)
    yield* Deferred.await(source.started)
    yield* store.expire([key])
    yield* Deferred.succeed(source.proceed, undefined)
    yield* Fiber.join(reading)
    // A resource lands behind its page: until the store holds the entry.
    yield* Effect.repeat(Effect.yieldNow, { until: () => Option.isSome(store.peek(key)) })
    const lifetime = yield* lifetimeOf(store, key)
    return {
      attempts: source.attempts.count,
      held: Option.getOrUndefined(Option.map(store.peek(key), (held) => held.data)),
      freshFor: Option.getOrUndefined(Option.map(lifetime, (left) => left.freshFor)),
      unsaid,
    }
  }).pipe(Effect.provide(Layer.merge(layerMemory, headless)))

describe.each(Object.entries(entries))(
  "a load made again after its key was made old in flight, read as %s",
  (_, entry) => {
    it.effect("is not fresh for what the dropped attempt's response said, when its own says nothing", () =>
      Effect.gen(function* () {
        const after = yield* freshAfterRetry(entry, Option.none())
        expect(after).toEqual({ attempts: 2, held: "answer 2", freshFor: after.unsaid, unsaid: after.unsaid })
      }),
    )

    it.effect("is fresh for what its own response says", () =>
      Effect.gen(function* () {
        const after = yield* freshAfterRetry(entry, Option.some("max-age=60"))
        expect(after).toEqual({ attempts: 2, held: "answer 2", freshFor: 60_000, unsaid: after.unsaid })
      }),
    )

    it.effect("is not timed by a word the dropped attempt says late, while the next one runs", () =>
      Effect.gen(function* () {
        const after = yield* freshAfterRetry(entry, Option.some("max-age=60"), true)
        expect(after).toEqual({ attempts: 2, held: "answer 2", freshFor: 60_000, unsaid: after.unsaid })
      }),
    )
  },
)
