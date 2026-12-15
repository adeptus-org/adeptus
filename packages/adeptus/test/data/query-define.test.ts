// Queries made with `define`: their fetch is their own, its services read where the
// query is read. No Layer per query, no list of them for the app to keep.
import { Context, Deferred, Effect, Exit, Fiber, Layer, Match, Schema } from "effect"
import { TestClock } from "effect/testing"
import { parseHTML } from "../support/html"
import { describe, expect, expectTypeOf, it, vi } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { read as readQuery } from "../../src/core/query/Read"
import type { ServicesOf } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, testCache } from "../support/defaults"
import { headless } from "../support/headless"

class Unavailable extends Schema.TaggedError<Unavailable>()("Unavailable", {}) {}
const Card = Schema.Struct({ id: Schema.String, title: Schema.String })
type Card = typeof Card.Type

class Api extends Context.Service<
  Api,
  {
    readonly list: (q: string) => Effect.Effect<ReadonlyArray<Card>, Unavailable>
    readonly owner: (id: string) => Effect.Effect<string>
  }
>()("query-define/Api") {}

const projectsTag = Query.tag("projects")

const CatalogList = Query.define("query-define/CatalogList", {
  args: { q: Schema.String },
  success: Schema.Array(Card),
  error: Unavailable,
  staleTime: "10 seconds",
  tags: () => [projectsTag],
  fetch: ({ q }) => Effect.flatMap(Api, (api) => api.list(q)),
})

const atlas: Card = { id: "1", title: "Atlas" }

describe("types and the services a fetch reads", () => {
  it.effect("runs the real query over a fake API and a store of its own, and asks for the API in its type", () =>
    Effect.gen(function* () {
      const list = vi.fn((_q: string) => Effect.succeed([atlas]))
      const TestApi = Layer.mock(Api, { list })
      const result = yield* CatalogList.get({ q: "atlas" }).pipe(Effect.provide(Layer.merge(TestApi, layerMemory)))
      expect(result).toEqual([atlas])
      expect(list).toHaveBeenCalledWith("atlas")
      // What `get` asks for: the API the fetch reads, and the store.
      expectTypeOf(CatalogList.get({ q: "" })).toEqualTypeOf<
        Effect.Effect<ReadonlyArray<Card>, Unavailable | import("../../src").InvalidQueryArgs, Api | Store.Ports>
      >()
      // @ts-expect-error Without the API the read does not run.
      const unprovided: Effect.Effect<ReadonlyArray<Card>, unknown, Store.Ports> = CatalogList.get({ q: "" })
      void unprovided
    }),
  )

  it("types its fetch by its schemas", () => {
    Query.define("query-define/typed", {
      args: { q: Schema.String },
      success: Schema.String,
      fetch: ({ q }) => {
        expectTypeOf(q).toEqualTypeOf<string>()
        return Effect.succeed(q)
      },
    })
    Query.define("query-define/wrong-result", {
      args: { q: Schema.String },
      success: Schema.String,
      // @ts-expect-error The fetch gives a number where `success` is a string.
      fetch: () => Effect.succeed(1),
    })
    Query.define("query-define/wrong-error", {
      success: Schema.String,
      // @ts-expect-error An error its `error` schema does not say.
      fetch: () => Effect.fail(new Unavailable()),
    })
    // @ts-expect-error Its arguments are `args`'.
    CatalogList.get({ query: "atlas" })
    // A fetch that reads nothing asks the app for nothing.
    const plain = Query.define("query-define/plain", { success: Schema.Number, fetch: () => Effect.succeed(1) })
    const route = Route.define({ id: "plain", query: () => Route.query(plain, {}) })
    expectTypeOf<ServicesOf<typeof route>>().toEqualTypeOf<never>()
    const listing = Route.define({ id: "listing", query: () => Route.query(CatalogList, { q: "" }) })
    expectTypeOf<ServicesOf<typeof listing>>().toEqualTypeOf<Api>()
  })
})

describe("one load shared, whoever reads", () => {
  it.live("two readers of one entry at once make one fetch", () =>
    Effect.gen(function* () {
      let fetches = 0
      const TestApi = Layer.mock(Api, {
        list: () => Effect.sync(() => (fetches++, [atlas])).pipe(Effect.delay("10 millis")),
      })
      const [a, b] = yield* Effect.all([CatalogList.get({ q: "x" }), CatalogList.get({ q: "x" })], {
        concurrency: 2,
      }).pipe(Effect.provide(Layer.merge(TestApi, layerMemory)))
      expect([a, b]).toEqual([[atlas], [atlas]])
      expect(fetches).toBe(1)
    }),
  )

  it.effect("a reader that leaves leaves the load to the one still waiting", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>()
      let fetches = 0
      const TestApi = Layer.mock(Api, {
        list: () =>
          Effect.andThen(
            Deferred.await(gate),
            Effect.sync(() => (fetches++, [atlas])),
          ),
      })
      const result = yield* Effect.gen(function* () {
        const first = yield* Effect.forkChild(CatalogList.get({ q: "left" }))
        const second = yield* Effect.forkChild(CatalogList.get({ q: "left" }))
        yield* Effect.yieldNow
        // The first started the load: it leaves once the load it lent its services to ends.
        const leaving = yield* Effect.forkChild(Fiber.interrupt(first))
        yield* Deferred.succeed(gate, undefined)
        const answer = yield* Fiber.join(second)
        yield* Fiber.join(leaving)
        return answer
      }).pipe(Effect.provide(Layer.merge(TestApi, layerMemory)))
      expect(result).toEqual([atlas])
      expect(fetches).toBe(1)
    }),
  )

  it.live("a query built from others asks again when a part is made old", () =>
    Effect.gen(function* () {
      const owners = new Map([["1", "Lucía"]])
      const OwnerOf = Query.define("query-define/OwnerOf", {
        args: { id: Schema.String },
        success: Schema.String,
        staleTime: "1 minute",
        fetch: ({ id }) => Effect.flatMap(Api, (api) => api.owner(id)),
      })
      const Titled = Query.define("query-define/Titled", {
        args: { id: Schema.String },
        success: Schema.String,
        staleTime: "1 minute",
        fetch: ({ id }) => Effect.map(OwnerOf.get({ id }), (owner) => `${id} by ${owner}`).pipe(Effect.orDie),
      })
      // What it asks for is what its parts read.
      expectTypeOf(Titled.get({ id: "1" })).toEqualTypeOf<
        Effect.Effect<string, import("../../src").InvalidQueryArgs, Api | Store.Ports>
      >()
      const TestApi = Layer.mock(Api, { owner: (id) => Effect.sync(() => owners.get(id) ?? "nobody") })
      const [before, after] = yield* Effect.gen(function* () {
        const before = yield* Titled.get({ id: "1" })
        owners.set("1", "Tomás")
        yield* OwnerOf.invalidate({ id: "1" })
        yield* Effect.sleep("10 millis")
        return [before, yield* Titled.get({ id: "1" })]
      }).pipe(Effect.provide(Layer.merge(TestApi, layerMemory)))
      expect(before).toBe("1 by Lucía")
      expect(after).toBe("1 by Tomás")
    }),
  )
})

describe("who keeps a service alive during a shared load", () => {
  class Connection extends Context.Service<Connection, { readonly who: string; open: boolean }>()(
    "query-define/Connection",
  ) {}
  /** A connection a Layer opens and closes, telling when. */
  const connection = (who: string, log: Array<string>) =>
    Layer.effect(
      Connection,
      Effect.acquireRelease(
        Effect.sync((): { readonly who: string; open: boolean } => ({ who, open: true })),
        (opened) =>
          Effect.sync(() => {
            opened.open = false
            log.push(`release ${who}`)
          }),
      ),
    )
  /** A query whose fetch waits for `gate`, then uses the connection of where it is read. */
  const using = (name: string, log: Array<string>, started: Deferred.Deferred<void>, gate: Deferred.Deferred<void>) =>
    Query.define(name, {
      success: Schema.String,
      fetch: () =>
        Effect.gen(function* () {
          const opened = yield* Connection
          log.push(`start ${opened.who}`)
          yield* Deferred.succeed(started, undefined)
          yield* Deferred.await(gate)
          log.push(`use ${opened.who} open=${opened.open}`)
          return `${opened.who}:${opened.open}`
        }),
    })

  it.effect.each(["get", "read"])("%s keeps the first reader's Layer alive until the shared load ends", (entry) =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const result = yield* Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const gate = yield* Deferred.make<void>()
        const Q = using("query-define/lent", log, started, gate)
        const read =
          entry === "get"
            ? Q.get({})
            : Effect.flatMap(Q.fetcher, (fetch) =>
                Effect.map(readQuery(Q.definition, {}, fetch), (answer) => answer.data),
              )
        const a = yield* Effect.forkChild(read.pipe(Effect.provide(connection("A", log))))
        yield* Deferred.await(started)
        const b = yield* Effect.forkChild(Q.get({}).pipe(Effect.provide(connection("B", log))))
        yield* Effect.yieldNow
        // A leaves while its load runs: its scope, and its connection, wait for the load.
        const leaving = yield* Effect.forkChild(Fiber.interrupt(a))
        yield* Effect.yieldNow
        expect(log).toEqual(["start A"])
        yield* Deferred.succeed(gate, undefined)
        const answer = yield* Fiber.join(b)
        yield* Fiber.join(leaving)
        return answer
      }).pipe(Effect.provide(Layer.merge(layerMemory, headless)))
      expect(result).toBe("A:true")
      // One fetch, its connection open when used, and closed only after.
      expect(log.slice(0, 2)).toEqual(["start A", "use A open=true"])
      expect([...log.slice(2)].sort()).toEqual(["release A", "release B"])
    }),
  )

  it.effect(
    "the loan lasts the whole shared load: a load made old in flight starts again on the same services, still lent",
    () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const result = yield* Effect.gen(function* () {
          const started = [yield* Deferred.make<void>(), yield* Deferred.make<void>()] as const
          const proceed = [yield* Deferred.make<void>(), yield* Deferred.make<void>()] as const
          let attempts = 0
          const Retried = Query.define("query-define/retried", {
            success: Schema.String,
            fetch: () =>
              Effect.gen(function* () {
                const opened = yield* Connection
                const attempt = attempts++
                log.push(`start ${attempt + 1} ${opened.who} open=${opened.open}`)
                yield* Deferred.succeed(started[attempt]!, undefined)
                yield* Deferred.await(proceed[attempt]!)
                log.push(`use ${attempt + 1} ${opened.who} open=${opened.open}`)
                return `${opened.who}:${opened.open}`
              }),
          })
          const a = yield* Effect.forkChild(Retried.get({}).pipe(Effect.provide(connection("A", log))))
          yield* Deferred.await(started[0])
          const b = yield* Effect.forkChild(Retried.get({}).pipe(Effect.provide(connection("B", log))))
          yield* Effect.yieldNow
          // Made old in flight: the store drops the first answer and loads again.
          yield* Retried.invalidate({})
          yield* Deferred.succeed(proceed[0], undefined)
          yield* Deferred.await(started[1])
          // A leaves between the attempts' answers: the second still has its connection.
          const leaving = yield* Effect.forkChild(Fiber.interrupt(a))
          yield* Effect.yieldNow
          yield* Deferred.succeed(proceed[1], undefined)
          const answer = yield* Fiber.join(b)
          yield* Fiber.join(leaving)
          return answer
        }).pipe(Effect.provide(Layer.merge(layerMemory, headless)))
        expect(result).toBe("A:true")
        expect(log.indexOf("use 2 A open=true")).toBeLessThan(log.indexOf("release A"))
      }),
  )

  it.effect.each(["another load takes the key", "the session moves to another store"] as const)(
    "the loan follows the fiber that got the service when %s: its cleanup still has it",
    (how) =>
      Effect.gen(function* () {
        const log: Array<string> = []
        yield* Effect.gen(function* () {
          const started = yield* Deferred.make<void>()
          const cleaning = yield* Deferred.make<void>()
          const resume = yield* Deferred.make<void>()
          const Owned = Query.define(`query-define/owned-${how}`, {
            success: Schema.String,
            fetch: () =>
              Effect.flatMap(Connection, (opened) =>
                Effect.ensuring(
                  Effect.andThen(Deferred.succeed(started, undefined), Effect.never),
                  Effect.gen(function* () {
                    log.push(`cleanup ${opened.who}`)
                    yield* Deferred.succeed(cleaning, undefined)
                    yield* Deferred.await(resume)
                    log.push(`cleanup used ${opened.who} open=${opened.open}`)
                  }),
                ),
              ),
          })
          const store = yield* Store.Store
          const a = yield* Effect.forkChild(Owned.get({}).pipe(Effect.provide(connection("A", log))))
          yield* Deferred.await(started)
          const other = yield* Effect.forkChild(
            Match.value(how).pipe(
              Match.when("another load takes the key", () =>
                Effect.gen(function* () {
                  // A forced read of the same key: its load replaces A's, which is interrupted.
                  yield* Owned.invalidate({})
                  const key = yield* Owned.keyOfEffect({})
                  yield* store.read(key, {
                    force: true,
                    staleMillis: 0,
                    schema: Owned.success,
                    load: Effect.succeed("other"),
                  })
                }),
              ),
              Match.orElse(() => store.rotate("someone else")),
            ),
          )
          yield* Deferred.await(cleaning)
          // A leaves while its load's cleanup still runs on A's connection.
          const leaving = yield* Effect.forkChild(Fiber.interrupt(a))
          yield* Effect.yieldNow
          yield* Deferred.succeed(resume, undefined)
          yield* Fiber.join(leaving)
          yield* Fiber.join(other)
        }).pipe(Effect.provide(Layer.merge(layerMemory, headless)))
        expect(log).toEqual(["cleanup A", "cleanup used A open=true", "release A"])
      }),
  )

  it.effect(
    "the store tells the read of its load as it starts it: a read that leaves at once ends its load before its services go",
    () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const result = yield* Effect.gen(function* () {
          const gate = yield* Deferred.make<void>()
          const Early = Query.define("query-define/early", {
            success: Schema.String,
            fetch: () =>
              Effect.gen(function* () {
                const opened = yield* Connection
                log.push(`start ${opened.who}`)
                yield* Deferred.await(gate)
                log.push(`use ${opened.who} open=${opened.open}`)
                return `${opened.who}:${opened.open}`
              }),
          })
          const a = yield* Effect.forkChild(Early.get({}).pipe(Effect.provide(connection("A", log))), {
            startImmediately: true,
          })
          // A leaves as soon as it has started: before its load has run a step.
          yield* Fiber.interrupt(a)
          yield* Deferred.succeed(gate, undefined)
          // Nothing was left of A's load: B's read loads the key again, with B's services.
          return yield* Early.get({}).pipe(Effect.provide(connection("B", log)))
        }).pipe(Effect.provide(Layer.merge(layerMemory, headless)))
        expect(result).toBe("B:true")
        expect(log).not.toContain("use A open=false")
        expect(log.slice(-3)).toEqual(["start B", "use B open=true", "release B"])
      }),
  )

  it.effect("a reader nobody else waits with ends its load when it leaves: a timeout around the read is kept", () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const answer = yield* Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const Slow = Query.define("query-define/slow", {
          success: Schema.String,
          fetch: () =>
            Effect.flatMap(Connection, (opened) =>
              Deferred.succeed(started, undefined).pipe(
                Effect.andThen(Effect.never),
                Effect.onInterrupt(() => Effect.sync(() => log.push(`ended ${opened.who} open=${opened.open}`))),
              ),
            ),
        })
        const timed = yield* Effect.forkChild(
          Slow.get({}).pipe(Effect.timeoutOption("1 second"), Effect.provide(connection("A", log))),
        )
        yield* Deferred.await(started)
        yield* TestClock.adjust("1 second")
        return yield* Fiber.join(timed)
      }).pipe(Effect.provide(Layer.mergeAll(layerMemory, headless)))
      expect(answer._tag).toBe("None")
      // The load ended first, while its connection was still open.
      expect(log).toEqual(["ended A open=true", "release A"])
    }),
  )

  it.effect("a reader that leaves while the service lives on leaves its load to the reader still waiting", () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const result = yield* Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const gate = yield* Deferred.make<void>()
        const Q = using("query-define/shared", log, started, gate)
        // The connection is the app's, outside both readers.
        const a = yield* Effect.forkChild(Q.get({}))
        yield* Deferred.await(started)
        const b = yield* Effect.forkChild(Q.get({}))
        yield* Effect.yieldNow
        const leaving = yield* Effect.forkChild(Fiber.interrupt(a))
        yield* Deferred.succeed(gate, undefined)
        const answer = yield* Fiber.join(b)
        yield* Fiber.join(leaving)
        return answer
      }).pipe(Effect.provide(Layer.merge(layerMemory, connection("app", log))))
      expect(result).toBe("app:true")
      expect(log).toEqual(["start app", "use app open=true", "release app"])
    }),
  )

  it.effect("a reader that only joined a load lends nothing, and leaves at once", () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      yield* Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const gate = yield* Deferred.make<void>()
        const Q = using("query-define/joined", log, started, gate)
        const a = yield* Effect.forkChild(Q.get({}).pipe(Effect.provide(connection("A", log))))
        yield* Deferred.await(started)
        const b = yield* Effect.forkChild(Q.get({}).pipe(Effect.provide(connection("B", log))))
        yield* Effect.yieldNow
        // B joined A's load: its connection is not in it, and goes with B.
        yield* Fiber.interrupt(b)
        expect(log).toEqual(["start A", "release B"])
        yield* Deferred.succeed(gate, undefined)
        expect(yield* Fiber.join(a)).toBe("A:true")
      }).pipe(Effect.provide(Layer.merge(layerMemory, headless)))
    }),
  )
})

describe("in a router", () => {
  const ProjectOf = Query.define("query-define/ProjectOf", {
    args: { id: Schema.String },
    success: Schema.Struct({ id: Schema.String, artwork: Schema.String }),
    staleTime: "1 minute",
    fetch: ({ id }) => Effect.succeed({ id, artwork: "atlas" }),
  })

  it.live("draws the page while a slow resource loads, and the resource arrives by itself", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>()
      const NotesOf = Query.define("query-define/NotesOf", {
        args: { artwork: Schema.String },
        success: Schema.Array(Schema.String),
        staleTime: "1 minute",
        fetch: () => Effect.andThen(Deferred.await(gate), Effect.succeed(["a note"])),
      })
      const project = Route.define({
        id: "project",
        params: Schema.Struct({ id: Schema.String }),
        query: ({ params }) => Route.query(ProjectOf, { id: params.id }),
        resources: ({ data }) => ({ notes: Route.query(NotesOf, { artwork: data.artwork }) }),
      })
      yield* Effect.gen(function* () {
        const memory = yield* Navigation.makeMemory("https://app.test/p/1")
        const router = yield* Router.make({ routes: Route.tree([{ path: "/p/:id", route: project }]) }).pipe(
          Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
        )
        yield* router.firstScreen
        const shown = router.snapshot().screen
        expect(shown._tag === "Ready" && shown.resources.notes._tag).toBe("Loading")
        yield* Deferred.succeed(gate, undefined)
        yield* Effect.promise(() =>
          expect
            .poll(() => {
              const screen = router.snapshot().screen
              return screen._tag === "Ready" && screen.resources.notes._tag
            })
            .toBe("Ready"),
        )
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless)))
    }),
  )

  it.effect("reads services from the branch's Layer", () =>
    Effect.gen(function* () {
      class Language extends Context.Service<Language, string>()("query-define/Language") {}
      const Greeting = Query.define("query-define/Greeting", {
        args: { language: Schema.String },
        success: Schema.String,
        staleTime: "1 minute",
        fetch: () => Effect.map(Language, (language) => `hola in ${language}`),
      })
      const greeted = Route.define({
        id: "greeted",
        provides: Layer.succeed(Language, "es"),
        query: () => Route.query(Greeting, { language: "es" }),
      })
      // The page provides the language, so the app doesn't need to.
      const tree = Route.tree([{ path: "/", route: greeted }])
      // Its routes are marked with what their place gives them: here, the page's own Layer.
      expectTypeOf(tree).toEqualTypeOf<
        import("../../src").RouteTree<import("../../src").Given<typeof greeted, Language>, never, never, never>
      >()
      yield* Effect.provide(
        Effect.gen(function* () {
          const router = yield* Router.make({ routes: tree })
          yield* router.firstScreen
          const screen = router.snapshot().screen
          expect(screen._tag === "Ready" && screen.data).toBe("hola in es")
        }).pipe(
          Effect.scoped,
          Effect.provide(Layer.mergeAll(layerMemory, Navigation.layerMemory("https://app.test/"))),
        ),
        headless,
      )
    }),
  )

  it.effect("draws on a server with each request's own services, two at once", () =>
    Effect.gen(function* () {
      class Region extends Context.Service<Region, string>()("query-define/Region") {}
      const Price = Query.define("query-define/Price", {
        args: { region: Schema.String },
        success: Schema.String,
        fetch: ({ region }) => Effect.map(Region, (own) => `${region}:${own}`),
      })
      const priced = Route.define({
        id: "priced",
        search: Schema.Struct({ region: Schema.String }),
        query: ({ search }) => Route.query(Price, { region: search.region }),
      })
      const app = WebRouter.define({
        router: routerOf([{ path: "/", route: priced }]),
        pages: { priced: { views: { ready: (props) => props.document.createTextNode(`[${props.data}]`) } } },
      })
      const handle = served(
        ServerRouter.handler(app, {
          cache: testCache,
          requestLayer: (request) => Layer.succeed(Region, new URL(request.url).searchParams.get("region") ?? "none"),
        }),
        DocumentShell.layerDom({
          template: `<!doctype html><html><body><main id="view"></main></body></html>`,
          parse: parseHTML,
        }),
      )
      const [eu, us] = yield* Effect.all(
        ["eu", "us"].map((region) =>
          Effect.provide(
            Effect.flatMap(handle(new Request(`https://app.test/?region=${region}`)), (response) =>
              Effect.promise(() => response.text()),
            ),
            headless,
          ),
        ),
        { concurrency: "unbounded" },
      )
      expect(eu).toContain("[eu:eu]")
      expect(us).toContain("[us:us]")
      expect(eu).toContain('"rendered":true')
    }),
  )
})

it.effect("each store holds its own entries: a read over a new one fetches again", () =>
  Effect.gen(function* () {
    let fetches = 0
    const TestApi = Layer.mock(Api, { list: () => Effect.sync(() => (fetches++, [atlas])) })
    const read = CatalogList.get({ q: "closing" }).pipe(Effect.provide(Layer.merge(TestApi, layerMemory)))
    expect(Exit.isSuccess(yield* Effect.exit(read))).toBe(true)
    expect(Exit.isSuccess(yield* Effect.exit(read))).toBe(true)
    expect(fetches).toBe(2)
  }),
)
