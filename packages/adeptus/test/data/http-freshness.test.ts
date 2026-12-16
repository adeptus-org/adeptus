// A query without a staleTime is reused for as long as its response says, and a load
// built from queries for no longer than they are: no time of its own past theirs.
import { Effect, Layer, Schema, Option } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { WebRouter } from "../../src/web"
import { parseHTML, payloadText } from "../support/html"
import type { AnyRoute, RouterService } from "../../src"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, memoryCache } from "../support/defaults"
import { headless } from "../support/headless"

/** A query over a fake HTTP API: each answer carries the Cache-Control it is given. */
function api(cacheControl: string | null) {
  const fetches: Array<string> = []
  class Item extends Query.Service<Item>()(`test/http/Item/${cacheControl}`, {
    args: { id: Schema.String },
    success: Schema.String,
  }) {
    static readonly layer = this.toLayer(({ id }, { respond }) =>
      Effect.sync(() => {
        fetches.push(id)
        if (cacheControl) respond(new Headers({ "cache-control": cacheControl }))
        return `item ${id} #${fetches.length}`
      }),
    )
  }
  return { fetches, Item }
}

const withServices = <A, R>(body: Effect.Effect<A, unknown, R>, layer: Layer.Layer<any>) =>
  body.pipe(Effect.provide(Layer.mergeAll(layerMemory, headless, layer)))

describe("a query without a staleTime", () => {
  it.effect("is fresh for what its response's max-age says", () =>
    Effect.gen(function* () {
      const { fetches, Item } = api("max-age=10")
      yield* withServices(
        Effect.gen(function* () {
          yield* Item.get({ id: "1" })
          yield* TestClock.adjust("5 seconds")
          yield* Item.get({ id: "1" })
          expect(fetches).toEqual(["1"])
          yield* TestClock.adjust("6 seconds")
          yield* Item.get({ id: "1" })
          expect(fetches).toEqual(["1", "1"])
        }),
        Item.layer,
      )
    }),
  )

  it.effect("whose response says nothing is asked again on each read: the browser's HTTP cache decides", () =>
    Effect.gen(function* () {
      const { fetches, Item } = api(null)
      yield* withServices(
        Effect.gen(function* () {
          yield* Item.get({ id: "1" })
          yield* Item.get({ id: "1" })
          expect(fetches).toEqual(["1", "1"])
        }),
        Item.layer,
      )
    }),
  )
})

describe("a load built from queries", () => {
  const navigating = (
    Item: ReturnType<typeof api>["Item"],
    body: (router: RouterService<AnyRoute>, loads: { count: number }) => Effect.Effect<void, unknown>,
  ) => {
    const loads = { count: 0 }
    const page = Route.define({
      id: "p",
      params: Schema.Struct({ id: Schema.String }),
      load: {
        staleTime: "1 minute",
        run: ({ params }) =>
          Effect.suspend(() => {
            loads.count++
            return Effect.map(Item.get({ id: params.id }), (item) => `page of ${item}`)
          }),
      },
    })
    const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
    return withServices(
      Effect.gen(function* () {
        const memory = yield* Navigation.makeMemory("https://app.test/")
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/p/:id", route: page },
          ]),
        }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
        yield* router.firstScreen
        yield* body(router, loads)
      }),
      Item.layer,
    )
  }

  it.effect("is fresh for no longer than the queries it read, whatever its own staleTime", () =>
    Effect.gen(function* () {
      const { fetches, Item } = api("max-age=5")
      yield* navigating(Item, (router, loads) =>
        Effect.gen(function* () {
          yield* router.navigate("/p/1")
          yield* router.navigate("/")
          // Within the item's 5 seconds: the page is drawn from the store, nothing runs.
          yield* router.navigate("/p/1")
          expect({ loads: loads.count, fetches: fetches.length }).toEqual({ loads: 1, fetches: 1 })
          yield* router.navigate("/")
          yield* TestClock.adjust("6 seconds")
          // Past them, though the page's own minute is not over: built again, and the item asked again.
          yield* router.navigate("/p/1")
          yield* TestClock.adjust("10 millis")
          expect(fetches.length).toBe(2)
          expect(loads.count).toBe(2)
        }),
      )
    }),
  )

  it.effect("that read a no-store answer is kept by nobody: each visit builds it again", () =>
    Effect.gen(function* () {
      const { fetches, Item } = api("no-store")
      yield* navigating(Item, (router, loads) =>
        Effect.gen(function* () {
          yield* router.navigate("/p/1")
          const shown = router.snapshot().screen
          expect(shown._tag === "Ready" && shown.data).toBe("page of item 1 #1")
          expect(Option.getOrNull(router.store.peek(shown._tag === "Ready" ? shown.key : ""))).toBeNull()
          yield* router.navigate("/")
          yield* router.navigate("/p/1")
          expect({ loads: loads.count, fetches: fetches.length }).toEqual({ loads: 2, fetches: 2 })
        }),
      )
    }),
  )
})

describe("a no-cache answer, back on its page", () => {
  const visit = (whenStale: "draw" | "wait") => {
    let fetches = 0
    class Item extends Query.Service<Item>()(`test/http/NoCache/${whenStale}`, {
      args: { id: Schema.String },
      success: Schema.String,
      whenStale,
    }) {
      static readonly layer = this.toLayer(({ id }, { respond }) =>
        Effect.sync(() => {
          respond(new Headers({ "cache-control": "private, no-cache", etag: `"${id}"` }))
          return `item ${id} #${++fetches}`
        }),
      )
    }
    const page = Route.define({
      id: "p",
      params: Schema.Struct({ id: Schema.String }),
      query: ({ params }) => Route.query(Item, { id: params.id }),
    })
    const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
    return withServices(
      Effect.gen(function* () {
        const memory = yield* Navigation.makeMemory("https://app.test/")
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/p/:id", route: page },
          ]),
        }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
        yield* router.firstScreen
        yield* router.navigate("/p/1")
        yield* router.navigate("/")
        yield* router.navigate("/p/1")
        const drawn = router.snapshot().screen
        yield* TestClock.adjust("10 millis")
        const after = router.snapshot().screen
        return {
          drawn: drawn._tag === "Ready" ? drawn.data : null,
          after: after._tag === "Ready" ? after.data : null,
          fetches,
        }
      }),
      Item.layer,
    )
  }

  it.effect("is drawn at once, and asked again behind it (the default)", () =>
    Effect.gen(function* () {
      expect(yield* visit("draw")).toEqual({ drawn: "item 1 #1", after: "item 1 #2", fetches: 2 })
    }),
  )

  it.effect("waits for that answer before it is drawn, for a query that must not be seen old", () =>
    Effect.gen(function* () {
      expect(yield* visit("wait")).toEqual({ drawn: "item 1 #2", after: "item 1 #2", fetches: 2 })
    }),
  )
})

describe("a no-cache answer shipped by a server's render", () => {
  it.effect("draws the first screen without asking again; the next visit asks", () =>
    Effect.gen(function* () {
      let fetches = 0
      class Item extends Query.Service<Item>()("test/http/Shipped", {
        args: { id: Schema.String },
        success: Schema.String,
      }) {
        static readonly layer = this.toLayer(({ id }, { respond }) =>
          Effect.sync(() => {
            respond(new Headers({ "cache-control": "private, no-cache", etag: `"${id}"` }))
            return `item ${id} #${++fetches}`
          }),
        )
      }
      const page = Route.define({
        id: "p",
        params: Schema.Struct({ id: Schema.String }),
        query: ({ params }) => Route.query(Item, { id: params.id }),
      })
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const routes = [
        { path: "/", route: home },
        { path: "/p/:id", route: page },
      ] as const
      const handle = served(
        ServerRouter.handler(
          WebRouter.define({
            router: routerOf(routes),
            pages: {
              home: { views: { ready: (props) => props.document.createTextNode(props.data) } },
              p: { views: { ready: (props) => props.document.createTextNode(props.data) } },
            },
          }),
          { cache: memoryCache },
        ),
        DocumentShell.layerDom({
          template: `<!doctype html><html><body><main id="view"></main></body></html>`,
          parse: (html) => parseHTML(html),
        }),
      )
      const html = yield* Effect.provide(
        Effect.flatMap(handle(new Request("https://app.test/p/1")), (r) => Effect.promise(() => r.text())).pipe(
          Effect.provide(Item.layer),
        ),
        headless,
      )
      const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(payloadText(html))
      expect(fetches).toBe(1)
      const seen = yield* withServices(
        Effect.gen(function* () {
          const memory = yield* Navigation.makeMemory("https://app.test/p/1")
          const router = yield* Router.make({
            routes: Route.tree(routes),
            hydrate: { identity: payload.identity, entries: payload.entries },
          }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
          yield* router.firstScreen
          yield* TestClock.adjust("10 millis")
          const onFirst = fetches
          yield* router.navigate("/")
          yield* router.navigate("/p/1")
          yield* TestClock.adjust("10 millis")
          return { onFirst, afterVisit: fetches, source: router.snapshot().source }
        }),
        Item.layer,
      )
      // The first screen is the server's answer; coming back, it is drawn and validated behind it.
      expect(seen).toEqual({ onFirst: 1, afterVisit: 2, source: "network" })
    }),
  )
})
