// An entry shipped from a server's render keeps the timing its answer had: a query
// fresh by HTTP for 2 seconds is not fresh for the query's default once adopted.
import { Effect, Layer, Schema } from "effect"
import { parseHTML, payloadText } from "../support/html"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, memoryCache } from "../support/defaults"
import { headless } from "../support/headless"

let fetches = 0
class Feed extends Query.Service<Feed>()("test/lifetime/Feed", { success: Schema.String, freshness: "http" }) {
  static readonly layer = this.toLayer((_, fetch) =>
    Effect.sync(() => {
      fetches++
      fetch.respond(new Headers({ "cache-control": "max-age=2, must-revalidate" }))
      return `feed ${fetches}`
    }),
  )
}
const feed = Route.define({ id: "feed", query: () => Route.query(Feed, {}) })
const routes = [{ path: "/feed", route: feed }] as const
const app = WebRouter.define({
  router: routerOf(routes),
  pages: { feed: { views: { ready: (props) => props.document.createTextNode(props.data) } } },
})

it("an adopted entry is fresh for what its response said (max-age=2), not the query's 30 seconds", async () => {
  const handle = served(
    ServerRouter.handler(app, { cache: memoryCache }),
    DocumentShell.layerDom({
      template: `<!doctype html><html><body><main id="view"></main></body></html>`,
      parse: (html) => parseHTML(html),
    }),
  )
  const html = await Effect.runPromise(
    Effect.provide(
      Effect.flatMap(handle(new Request("https://app.test/feed")), (response) =>
        Effect.promise(() => response.text()),
      ).pipe(Effect.provide(Feed.layer)),
      headless,
    ),
  )
  const raw = payloadText(html)
  const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(raw)
  expect(payload.entries[0]?.lifetime.freshFor).toBeLessThanOrEqual(2000)
  expect(payload.entries[0]?.lifetime.usableFor).toBeLessThanOrEqual(2000)
  expect(fetches).toBe(1)

  await Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const memory = yield* Navigation.makeMemory("https://app.test/feed")
        const router = yield* Router.make({
          routes: Route.tree(routes),
          hydrate: { identity: payload.identity, entries: payload.entries },
        }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.data).toBe("feed 1")
        expect(fetches).toBe(1)
        // Three seconds later, past its max-age: no longer fresh, so a read loads it again.
        yield* TestClock.adjust("3 seconds")
        expect(yield* Feed.get({})).toBe("feed 2")
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.mergeAll(layerMemory, Feed.layer)),
        Effect.provide(TestClock.layer()),
      ),
      headless,
    ),
  )
})
