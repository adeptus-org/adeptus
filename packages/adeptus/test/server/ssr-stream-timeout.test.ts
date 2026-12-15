import { Duration, Effect, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { parseHTML } from "../support/html"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"

const template = "<html><body><main id=view></main></body></html>"
const dom = (html: string) => parseHTML(html)
const url = "https://ssr.test/"

class Headline extends Query.Service<Headline>()("ssr-timeout/Headline", { success: Schema.String }) {}
class Slow extends Query.Service<Slow>()("ssr-timeout/Slow", { success: Schema.String }) {}

const page = Route.define({
  id: "home",
  query: () => Route.query(Headline, {}),
  resources: () => ({ slow: Route.query(Slow, {}) }),
})
const site = WebRouter.define({
  router: routerOf([{ path: "/", route: page }]),
  pages: { home: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
})

/** A handler whose late query never answers, and what it saw of its own end. */
const setup = (streamTimeout?: Duration.Input) => {
  const seen = { fetchAborted: false, released: false }
  const handle = served(
    ServerRouter.handler(site, {
      cache: testCache,
      ...(streamTimeout ? { streamTimeout } : {}),
      requestLayer: () =>
        Layer.mergeAll(
          Headline.toLayer(() => Effect.succeed("headline")),
          Slow.toLayer(
            Effect.acquireRelease(
              Effect.succeed((_: {}, { signal }: Query.Fetch) =>
                Effect.andThen(
                  Effect.sync(() =>
                    signal.addEventListener("abort", () => {
                      seen.fetchAborted = true
                    }),
                  ),
                  Effect.never,
                ),
              ),
              () =>
                Effect.sync(() => {
                  seen.released = true
                }),
            ),
          ),
        ),
    }),
    DocumentShell.layerDom({ template, parse: dom }),
  )
  return { handle, seen }
}

it("ends the document at streamTimeout and leaves a late entry still loading to the client", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const { handle, seen } = setup("5 seconds")
        const response = yield* handle(new Request(url))
        const reading = yield* Effect.forkChild(Effect.promise(() => response.text()))
        yield* TestClock.adjust("4 seconds")
        expect(reading.pollUnsafe()).toBeUndefined()
        expect(seen.released).toBe(false)
        yield* TestClock.adjust("1 second")
        const html = yield* Fiber.join(reading)
        // Ended as a document does: the queue's end, the payload naming the pending entry,
        // and no entry for it.
        expect(html).toContain(".end()</script>")
        expect(html).not.toContain("data-router-late")
        expect(html.trimEnd().endsWith("</html>")).toBe(true)
        const { document } = parseHTML(html)
        expect(JSON.parse(document.querySelector("#router-state")!.textContent!)).toMatchObject({
          pending: [{ query: "ssr-timeout/Slow" }],
        })
        yield* Effect.yieldNow
        expect(seen).toEqual({ fetchAborted: true, released: true })
      }).pipe(Effect.provide(TestClock.layer())),
      headless,
    ),
  ))

it("closes the request scope of a body nobody reads at twice streamTimeout (60 s by default)", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const { handle, seen } = setup()
        const response = yield* handle(new Request(url))
        expect(response.status).toBe(200)
        yield* TestClock.adjust("119 seconds")
        expect(seen.released).toBe(false)
        yield* TestClock.adjust("1 second")
        yield* Effect.yieldNow
        expect(seen).toEqual({ fetchAborted: true, released: true })
      }).pipe(Effect.provide(TestClock.layer())),
      headless,
    ),
  ))
