// What a schema says is a secret (Schema.Redacted) never leaves a server's render: not
// in the HTML, not in its payload, not streamed. The client loads it. Said once.
import { Effect, Layer, Logger, Redacted, Schema } from "effect"
import { parseHTML, payloadText } from "../support/html"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, memoryCache } from "../support/defaults"
import { headless } from "../support/headless"

const SECRET = "s3cr3t-token-value"
const fetches = { account: 0, token: 0 }

class Account extends Query.Service<Account>()("test/redacted/Account", {
  success: Schema.Struct({ name: Schema.String }),
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(() => Effect.sync(() => (fetches.account++, { name: "Ana" })))
}
class ApiToken extends Query.Service<ApiToken>()("test/redacted/ApiToken", {
  success: Schema.Struct({ token: Schema.Redacted(Schema.String) }),
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(() => Effect.sync(() => (fetches.token++, { token: Redacted.make(SECRET) })))
}

// A page whose resource is a secret, and one whose data is.
const settings = Route.define({
  id: "settings",
  query: () => Route.query(Account, {}),
  resources: () => ({
    token: Route.query(ApiToken, {}),
    attempted: Route.query(ApiToken, {}, { delivery: "hydrate-no-store" }),
  }),
})
const tokenPage = Route.define({ id: "token", query: () => Route.query(ApiToken, {}) })
const routes = [
  { path: "/settings", route: settings },
  { path: "/token", route: tokenPage },
] as const
const text = (document: Document, value: string) => document.createTextNode(value)
const app = WebRouter.define({
  router: routerOf(routes),
  pages: {
    settings: { views: { ready: (props) => text(props.document, props.data.name) } },
    token: { views: { ready: (props) => text(props.document, Redacted.value(props.data.token)) } },
  },
})
const handle = served(
  ServerRouter.handler(app, { cache: memoryCache }),
  DocumentShell.layerDom({
    template: `<!doctype html><html><body><main id="view"></main></body></html>`,
    parse: (html) => parseHTML(html),
  }),
)

const render = (path: string, warnings: Array<string>) =>
  Effect.gen(function* () {
    const response = yield* handle(new Request(`https://app.test${path}`)).pipe(
      Effect.provide(Layer.mergeAll(Account.layer, ApiToken.layer)),
    )
    const html = yield* Effect.promise(() => response.text())
    const raw = payloadText(html)
    return { html, payload: Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(raw) }
  }).pipe(
    Effect.provide(Layer.merge(layerMemory, headless)),
    Effect.provide(Logger.layer([Logger.make(({ message }) => warnings.push(String(message)))])),
  )

describe("Schema.Redacted on a server's render", () => {
  it.effect("a resource whose schema holds one is neither shipped nor streamed, nor loaded on the server", () =>
    Effect.gen(function* () {
      const warnings: Array<string> = []
      fetches.token = 0
      const { html, payload } = yield* render("/settings", warnings)
      expect(payload).toMatchObject({ screen: "Ready", rendered: true })
      expect(html).toContain("Ana")
      expect(html).not.toContain(SECRET)
      expect(payload.entries.map((entry) => entry.query)).toEqual(["test/redacted/Account"])
      expect(payload.pending).toEqual([])
      expect(fetches.token).toBe(0)
      expect(warnings.filter((w) => w.includes("test/redacted/ApiToken"))).toHaveLength(1)
    }),
  )

  it.effect("a screen whose data holds one is left to the client, and that is said once", () =>
    Effect.gen(function* () {
      const warnings: Array<string> = []
      for (const path of ["/token", "/token"]) {
        const { html, payload } = yield* render(path, warnings)
        expect(payload).toMatchObject({ rendered: false, entries: [] })
        expect(html).not.toContain(SECRET)
      }
      // Once per query for the handler: the token's query was said already, above.
      expect(warnings.filter((w) => w.includes("test/redacted/ApiToken"))).toHaveLength(0)
    }),
  )
})
