// What a schema says is a secret (Schema.Redacted) never leaves a server's render: not
// in the HTML, not in its payload, not streamed. The client loads it. Said once.
import { Effect, Layer, Logger, Redacted, Schema } from "effect"
import { parseHTML } from "linkedom"
import { describe, expect, it } from "vitest"
import { Query, Route } from "../src/router"
import { Store } from "../src/router/advanced"
import { ServerPayload, ServerRouter } from "../src/router/server"
import { Page } from "../src/router/web"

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
const settings = Route.define("/settings", {
  id: "settings",
  load: () => Route.query(Account, {}),
  resources: () => ({ token: Route.query(ApiToken, {}) }),
})
const tokenPage = Route.define("/token", { id: "token", load: () => Route.query(ApiToken, {}) })
const outputPage = Route.define("/out", {
  id: "out",
  load: () => Route.output(Schema.Struct({ token: Schema.Redacted(Schema.String) }), Effect.succeed({ token: Redacted.make(SECRET) })),
})
const routes = [settings, tokenPage, outputPage] as const
const text = (document: Document, value: string) => document.createTextNode(value)
const pages = [
  Page.of(settings, { views: { ready: (props) => text(props.document, props.data.name) } }),
  Page.of(tokenPage, { views: { ready: (props) => text(props.document, Redacted.value(props.data.token)) } }),
  Page.of(outputPage, { views: { ready: (props) => text(props.document, Redacted.value(props.data.token)) } }),
]
const handle = ServerRouter.handler({ routes, pages, template: `<!doctype html><html><body><main id="view"></main></body></html>`, dom: (html) => parseHTML(html) })

const render = (path: string, warnings: Array<string>) =>
  Effect.runPromise(Effect.gen(function*() {
    const response = yield* handle(new Request(`https://app.test${path}`)).pipe(Effect.provide(Layer.mergeAll(Account.layer, ApiToken.layer)))
    const html = yield* Effect.promise(() => response.text())
    const raw = html.match(/<script id="router-state" type="application\/json">(.*?)<\/script>/s)?.[1] ?? ""
    return { html, payload: Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(raw) }
  }).pipe(
    Effect.provide(Store.layerMemory),
    Effect.provide(Logger.layer([Logger.make(({ message }) => warnings.push(String(message)))])),
  ))

describe("Schema.Redacted on a server's render", () => {
  it("a resource whose schema holds one is neither shipped nor streamed, nor loaded on the server", async () => {
    const warnings: Array<string> = []
    fetches.token = 0
    const { html, payload } = await render("/settings", warnings)
    expect(payload).toMatchObject({ screen: "Ready", rendered: true })
    expect(html).toContain("Ana")
    expect(html).not.toContain(SECRET)
    expect(payload.entries.map((entry) => entry.query)).toEqual(["test/redacted/Account"])
    expect(payload.pending).toEqual([])
    expect(fetches.token).toBe(0)
    expect(warnings.filter((w) => w.includes("test/redacted/ApiToken"))).toHaveLength(1)
  })

  it("a screen whose data holds one is left to the client, and that is said once", async () => {
    const warnings: Array<string> = []
    for (const path of ["/token", "/out", "/token"]) {
      const { html, payload } = await render(path, warnings)
      expect(payload).toMatchObject({ rendered: false, entries: [] })
      expect(html).not.toContain(SECRET)
    }
    // Once per query or route for the handler: the token's query was said already, above.
    expect(warnings.filter((w) => w.includes("route out"))).toHaveLength(1)
    expect(warnings.filter((w) => w.includes("test/redacted/ApiToken"))).toHaveLength(0)
  })
})
