// Edge cases of the app as a whole, each one as the app sees it: queries revalidated at
// once or made old while they load, a session change whose cleanup fails, a streamed
// resource interrupted on its own, shipped entries adopted late, an action whose
// invalidates throws and a route whose own key throws.
import { Clock, Deferred, Effect, Fiber, Layer, Result, Schema, Stream, SubscriptionRef } from "effect"
import type { Duration, Scope } from "effect"
import { parseHTML } from "../support/html"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, QueryKeyDefect, Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { AnyRoute, RouterOptions } from "../../src"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, storeLayer, testCache } from "../support/defaults"
import { drawsNothing, headless, type Drawing } from "../support/headless"

const withClock = <A, R>(body: Effect.Effect<A, unknown, R>, layer: Layer.Layer<any>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      return yield* body
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, layer)),
      Effect.provide(TestClock.layer()),
    ),
  )

describe("a query built from one that must be revalidated at once", () => {
  it("is not reused past it: the next read asks the origin again", async () => {
    const fetches: Array<string> = []
    class Child extends Query.Service<Child>()("test/astra/1/Child", { success: Schema.String }) {
      static readonly layer = this.toLayer((_, { respond }) =>
        Effect.sync(() => {
          fetches.push("child")
          respond(new Headers({ "cache-control": "max-age=0, must-revalidate" }))
          return `child #${fetches.length}`
        }),
      )
    }
    class Parent extends Query.Service<Parent>()("test/astra/1/Parent", {
      success: Schema.String,
      staleTime: "1 minute",
    }) {
      static readonly layer = this.toLayer(() =>
        Effect.map(Effect.orDie(Child.get({})), (child) => `parent of ${child}`),
      )
    }
    await withClock(
      Effect.gen(function* () {
        expect(yield* Parent.get({})).toBe("parent of child #1")
        expect(yield* Parent.get({})).toBe("parent of child #2")
        expect(fetches).toEqual(["child", "child"])
      }),
      Layer.provideMerge(Parent.layer, Child.layer),
    )
  })
})

describe("a session change whose cleanup fails", () => {
  it("still moves to the new session: a later navigation ends, and the new session reads its own store", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
        const signedIn = yield* SubscriptionRef.make("alice")
        const fetches: Array<string> = []
        class Inbox extends Query.Service<Inbox>()("test/astra/2/Inbox", {
          success: Schema.String,
          staleTime: "1 minute",
        }) {
          static readonly layer = this.toLayer(() =>
            Effect.map(SubscriptionRef.get(signedIn), (user) => (fetches.push(user), `inbox of ${user}`)),
          )
        }
        const inbox = Route.define({
          id: "inbox",
          // Alice's cleanup fails; Bob's does not.
          provides: Layer.effectDiscard(
            Effect.gen(function* () {
              const user = yield* SubscriptionRef.get(signedIn)
              yield* Effect.addFinalizer(() =>
                Effect.when(Effect.die("cleanup failed"), Effect.succeed(user === "alice")),
              )
            }),
          ),
          query: () => Route.query(Inbox, {}),
        })
        const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
        const services = yield* Layer.build(
          Layer.mergeAll(Inbox.layer, storeLayer, Layer.merge(Session.fromRef(signedIn), drawsNothing)),
        )
        const memory = yield* Navigation.makeMemory("https://app.test/inbox")
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/inbox", route: inbox },
            { path: "/", route: home },
          ]),
        }).pipe(Effect.provide(services), Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
        yield* router.firstScreen
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "inbox of alice" })
        yield* SubscriptionRef.set(signedIn, "bob")
        yield* Effect.sleep("20 millis")
        yield* router.navigate("/").pipe(Effect.timeout("1 second"))
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "home" })
        yield* router.navigate("/inbox").pipe(Effect.timeout("1 second"))
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "inbox of bob" })
        expect(fetches).toEqual(["alice", "bob"])
      }).pipe(Effect.scoped, Effect.provide(KeyValueStore.layerMemory), Effect.provide(TestClock.layer())),
    ))
})

describe("a streamed resource that is interrupted on its own", () => {
  it("is left to the client: its sibling and the end of the document still arrive", async () => {
    const gate = Effect.runSync(Deferred.make<void>())
    class Broken extends Query.Service<Broken>()("test/astra/3/Broken", {
      success: Schema.String,
      staleTime: "1 minute",
    }) {
      static readonly layer = this.toLayer(() => Effect.andThen(Deferred.await(gate), Effect.interrupt))
    }
    class Sound extends Query.Service<Sound>()("test/astra/3/Sound", {
      success: Schema.String,
      staleTime: "1 minute",
    }) {
      static readonly layer = this.toLayer(() =>
        Effect.andThen(Effect.andThen(Deferred.await(gate), Effect.sleep("5 millis")), Effect.succeed("sound")),
      )
    }
    class Shell extends Query.Service<Shell>()("test/astra/3/Shell", {
      success: Schema.String,
      staleTime: "1 minute",
    }) {
      static readonly layer = this.toLayer(() => Effect.succeed("page"))
    }
    const page = Route.define({
      id: "page",
      query: () => Route.query(Shell, {}),
      resources: () => ({ broken: Route.query(Broken, {}), sound: Route.query(Sound, {}) }),
    })
    const handle = served(
      ServerRouter.handler(
        WebRouter.define({
          router: routerOf([{ path: "/", route: page }]),
          pages: { page: { views: { ready: (props) => props.document.createTextNode(props.data) } } },
        }),
        {
          cache: testCache,
          // Held until the body ends: a late resource's fetch outlives the handler's Effect.
          requestLayer: () => Layer.mergeAll(Shell.layer, Broken.layer, Sound.layer),
        },
      ),
      DocumentShell.layerDom({
        template: `<!doctype html><html><body><main id="view"></main></body></html>`,
        parse: (html) => parseHTML(html),
      }),
    )
    const response = await Effect.runPromise(Effect.provide(handle(new Request("https://app.test/")), headless))
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    const first = await reader.read()
    expect(decoder.decode(first.value)).toContain("page")
    Effect.runSync(Deferred.succeed(gate, undefined))
    let rest = ""
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += decoder.decode(chunk.value)
    expect(rest).toContain("data-router-late")
    expect(rest).toContain("sound")
    expect(rest).toMatch(/<\/body><\/html>$/)
  })
})

describe("entries a server shipped, adopted some time after they arrived", () => {
  const world = () => {
    const fetches: Array<string> = []
    class Feed extends Query.Service<Feed>()("test/astra/4/Feed", { success: Schema.String, freshness: "http" }) {
      static readonly layer = this.toLayer((_, { respond }) =>
        Effect.sync(() => {
          fetches.push("feed")
          respond(new Headers({ "cache-control": "max-age=2, must-revalidate" }))
          return `feed #${fetches.length}`
        }),
      )
    }
    class Shell extends Query.Service<Shell>()("test/astra/4/Shell", {
      success: Schema.String,
      staleTime: "1 minute",
    }) {
      static readonly layer = this.toLayer(() => Effect.sync(() => (fetches.push("shell"), "shell")))
    }
    const feed = Route.define({ id: "feed", query: () => Route.query(Feed, {}) })
    const shell = Route.define({
      id: "shell",
      query: () => Route.query(Shell, {}),
      resources: () => ({ feed: Route.query(Feed, {}) }),
    })
    const shipped = (key: Store.DataKey, query: string, value: string) => ({
      key,
      query,
      lifetime: { freshFor: 2000, usableFor: 2000 },
      result: { _tag: "Success" as const, value },
    })
    return {
      fetches,
      Feed,
      Shell,
      routes: Route.tree([
        { path: "/feed", route: feed },
        { path: "/shell", route: shell },
      ]),
      feedEntry: shipped(Feed.keyOf({})!, "test/astra/4/Feed", "shipped feed"),
      shellEntry: shipped(Shell.keyOf({})!, "test/astra/4/Shell", "shipped shell"),
    }
  }
  const hydrated = (
    w: ReturnType<typeof world>,
    at: string,
    waited: Duration.Input,
    hydrate: (receivedAt: number) => NonNullable<RouterOptions<AnyRoute>["hydrate"]>,
  ) =>
    Effect.gen(function* () {
      const receivedAt = yield* Clock.currentTimeMillis
      yield* TestClock.adjust(waited)
      const memory = yield* Navigation.makeMemory(`https://app.test${at}`)
      const router = yield* Router.make({ routes: w.routes, hydrate: hydrate(receivedAt) }).pipe(
        Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      )
      yield* router.firstScreen
      return router
    })
  type World = ReturnType<typeof world>
  const run = (
    w: World,
    body: Effect.Effect<
      void,
      unknown,
      | Scope.Scope
      | Store.Store
      | Store.Ports
      | Session.SessionIdentity
      | Drawing
      | Layer.Success<World["Feed"]["layer"]>
      | Layer.Success<World["Shell"]["layer"]>
    >,
  ) =>
    Effect.runPromise(
      body.pipe(
        Effect.scoped,
        Effect.provide(Layer.mergeAll(layerMemory, headless, w.Feed.layer, w.Shell.layer)),
        Effect.provide(TestClock.layer()),
      ),
    )

  it("within its max-age: drawn and read without the origin", () => {
    const w = world()
    return run(
      w,
      Effect.gen(function* () {
        const router = yield* hydrated(w, "/feed", "1 second", (receivedAt) => ({
          identity: "",
          entries: [w.feedEntry],
          receivedAt,
        }))
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "shipped feed" })
        expect(yield* w.Feed.get({})).toBe("shipped feed")
        expect(w.fetches).toEqual([])
      }),
    )
  })

  it("past its max-age by the time it is adopted: the next read asks the origin", () => {
    const w = world()
    return run(
      w,
      Effect.gen(function* () {
        yield* hydrated(w, "/feed", "5 seconds", (receivedAt) => ({ identity: "", entries: [w.feedEntry], receivedAt }))
        expect(yield* w.Feed.get({})).toBe("feed #1")
        expect(w.fetches).toEqual(["feed"])
      }),
    )
  })

  it("a late entry counts from when it arrived too", () => {
    const w = world()
    return run(
      w,
      Effect.gen(function* () {
        yield* hydrated(w, "/shell", "5 seconds", (receivedAt) => ({
          identity: "",
          render: "r",
          entries: [w.shellEntry],
          pending: [{ key: w.feedEntry.key, query: w.feedEntry.query }],
          late: Stream.make({ render: "r", identity: "", entry: w.feedEntry, receivedAt }),
        }))
        yield* Effect.yieldNow
        expect(yield* w.Feed.get({})).toBe("feed #1")
        expect(w.fetches).toEqual(["feed"])
      }),
    )
  })
})

describe("a query's load made old while it ran, and loaded again", () => {
  it("is timed by what the attempt that was kept said, not by the one dropped", async () => {
    const gate = Effect.runSync(Deferred.make<void>())
    const started = Effect.runSync(Deferred.make<void>())
    let fetches = 0
    class Item extends Query.Service<Item>()("test/astra/5/Item", { success: Schema.String }) {
      static readonly layer = this.toLayer((_, { respond }) =>
        Effect.gen(function* () {
          fetches++
          // The first attempt says it is good for two minutes, and is made old before it ends;
          // the second says nothing: no read may reuse it.
          if (fetches === 1) {
            respond(new Headers({ "cache-control": "max-age=120" }))
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(gate)
          }
          return `item #${fetches}`
        }),
      )
    }
    await withClock(
      Effect.gen(function* () {
        const first = yield* Effect.forkChild(Item.get({}))
        yield* Deferred.await(started)
        yield* Item.invalidate({})
        yield* Deferred.succeed(gate, undefined)
        expect(yield* Fiber.join(first)).toBe("item #2")
        expect(yield* Item.get({})).toBe("item #3")
        expect(fetches).toBe(3)
      }),
      Item.layer,
    )
  })
})

describe("an action saved once whose invalidates throws", () => {
  it("is done, not pending, and the screen is loaded again without running it twice", () =>
    Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          let writes = 0
          let loads = 0
          const home = Route.define({
            id: "home",
            load: () => Effect.sync(() => ++loads),
            actions: ({ action }) => ({
              save: action({
                run: () => Effect.sync(() => ++writes),
                invalidates: () => {
                  throw new Error("invalidates failed")
                },
              }),
            }),
          })
          const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: home }]) })
          yield* router.firstScreen
          const exit = yield* Effect.exit(router.act(home, "save", "/"))
          expect(exit).toMatchObject({ _tag: "Success", value: 1 })
          expect(router.snapshot().actions["/#save"]?.status).not.toBe("pending")
          yield* Effect.sleep("20 millis")
          expect(writes).toBe(1)
          expect(loads).toBe(2)
        }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, Navigation.layerMemory("https://app.test/")))),
        headless,
      ),
    ))
})

describe("a route whose own key throws", () => {
  it("throws inside its Effect, and its Result says QueryKeyDefect", async () => {
    const route = Route.define({
      id: "k",
      load: () => Effect.void,
      key: () => {
        throw new Error("no key")
      },
    })
    const address = { params: {}, url: new URL("https://app.test/k") }
    const effect = route.cacheKeyEffect(address)
    const exit = await Effect.runPromiseExit(effect)
    expect(exit._tag).toBe("Failure")
    const result = route.cacheKeyResult(address)
    expect(Result.isFailure(result) && result.failure).toBeInstanceOf(QueryKeyDefect)
  })
})
