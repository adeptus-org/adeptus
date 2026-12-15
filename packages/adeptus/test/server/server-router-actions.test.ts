// ServerRouter.handler({ actions }) dispatches GET to SSR and POST/PATCH to ServerActions with the same requestLayer.
import { Context, Effect, Layer, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { FormAction, Query, Route } from "../../src"
import { ServerActions, ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

class Counter extends Context.Service<
  Counter,
  {
    readonly current: () => number
    readonly add: (delta: number) => Effect.Effect<number>
  }
>()("test/unified-handler/Counter") {}

it.effect(
  "ServerRouter.handler({ actions }) serves SSR on GET and dispatches actions on POST with the same requestLayer",
  () =>
    Effect.gen(function* () {
      let value = 10
      const counterLayer = Layer.succeed(Counter, {
        current: () => value,
        add: (delta) =>
          Effect.sync(() => {
            value += delta
            return value
          }),
      })

      const countQ = Query.define("test/unified-handler/count", {
        success: Schema.Number,
        fetch: () => Effect.map(Counter, (c) => c.current()),
      })
      const bumpForm = FormAction.define({
        input: Schema.Struct({ delta: Schema.NumberFromString }),
        success: Schema.Number,
        error: Schema.String,
      })
      const home = Route.define({
        id: "home",
        query: () => Route.query(countQ, {}),
        actions: ({ action }) => ({
          bump: action({ ...bumpForm, invalidates: () => [countQ] }),
        }),
      })
      const app = WebRouter.define({
        router: routerOf([{ path: "/", route: home }]),
        pages: {
          home: { views: { ready: Page.template(home, (page, ui) => ui.el("p", {}, `Count: ${page.data}`)) } },
        },
      })

      const handle = served(
        ServerRouter.handler(app, {
          cache: testCache,
          requestLayer: () => counterLayer,
          actions: [
            ServerActions.bind(
              home,
              "bump",
              bumpForm,
              ({ input }) => Effect.flatMap(Counter, (c) => c.add(input.delta)),
              {
                redirect: "/",
              },
            ),
          ],
        }),
        DocumentShell.layer(
          "<!doctype html><html><body><main><!--router-view--></main><!--router-tail--></body></html>",
        ),
      )

      // 1. GET renders SSR HTML using requestLayer
      const getRes = yield* Effect.provide(handle(new Request("https://app.test/")), headless)
      expect(getRes.status).toBe(200)
      expect(yield* Effect.promise(() => getRes.text())).toContain("Count: 10")

      // 2. Enhanced POST dispatches to ServerActions with the same requestLayer and returns JSON result
      const postRes = yield* Effect.provide(
        handle(
          new Request("https://app.test/", {
            method: "POST",
            headers: { origin: "https://app.test", accept: "application/vnd.adeptus.action+json" },
            body: new URLSearchParams({ intent: "bump", delta: "5" }),
          }),
        ),
        headless,
      )
      expect(postRes.status).toBe(200)
      expect(yield* Effect.promise(() => postRes.json())).toEqual({ _tag: "Success", value: 15 })

      // 3. Native document POST redirects with 303 See Other
      const nativeRes = yield* Effect.provide(
        handle(
          new Request("https://app.test/", {
            method: "POST",
            headers: { origin: "https://app.test", accept: "text/html" },
            body: new URLSearchParams({ intent: "bump", delta: "2" }),
          }),
        ),
        headless,
      )
      expect(nativeRes.status).toBe(303)
      expect(nativeRes.headers.get("location")).toBe("/")
      expect(value).toBe(17)
    }),
)
