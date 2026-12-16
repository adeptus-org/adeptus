// A value that breaks the schema that ships it is a bug in the app. The server says so
// in its log, with the schema's issue, instead of leaving the browser to find out.
import { Cause, Effect, Layer, Logger, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { Route } from "../../src"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import { parseHTML } from "../support/html"
import { layerMemory, memoryCache } from "../support/defaults"
import * as Store from "../../src/core/store/Store"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

// A loader that a cast let through: the type says a number, the value is not one.
const price = Route.define({
  id: "price",
  load: { success: Schema.Struct({ amount: Schema.Finite }), run: () => Effect.succeed({ amount: Number.NaN }) },
  ssr: true,
})
const text = (document: Document, value: string) => document.createTextNode(value)
const app = WebRouter.define({
  router: routerOf([{ path: "/price", route: price }]),
  pages: {
    price: { views: { ready: (props) => text(props.document, String(props.data.amount)) } },
  },
})
const shell = DocumentShell.layerDom({
  template: `<!doctype html><html><body><main></main></body></html>`,
  parse: (html) => parseHTML(html),
})
const handlers = {
  "a cache": served(ServerRouter.handler(app, { cache: memoryCache }), shell),
  "no cache": served(ServerRouter.handler(app, { cache: Store.none }), shell),
}

it.effect.each(Object.entries(handlers))(
  "answers 500 and logs the schema's issue when a value cannot be shipped, with %s",
  ([, handle]) =>
    Effect.gen(function* () {
      const errors: Array<string> = []
      const status = yield* Effect.gen(function* () {
        const response = yield* handle(new Request("https://app.test/price")).pipe(Effect.orDie)
        yield* Effect.promise(() => response.text())
        return response.status
      }).pipe(
        Effect.provide(Layer.merge(layerMemory, headless)),
        Effect.provide(
          Logger.layer([
            Logger.make(({ message, logLevel, cause }) => {
              if (logLevel === "Error") errors.push(`${String(message)}\n${Cause.pretty(cause)}`)
            }),
          ]),
        ),
      )
      expect(status).toBe(500)
      const logged = errors.join("\n")
      expect(logged).toMatch(/does not match its (success )?schema/)
      expect(logged).toContain("amount")
    }),
)
