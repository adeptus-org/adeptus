import { Cause, Deferred, Effect, Layer, Logger, Schema, SchemaGetter } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { Store } from "../../src/advanced"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { memoryCache, testCache } from "../support/defaults"
import { headless } from "../support/headless"

const shell = "<!doctype html><html><body><main><!--router-view--></main><!--router-tail--></body></html>"

it("streams two aliases of a query from its decoded answer without constructing a DOM or loading it twice", async () => {
  const gate = Effect.runSync(Deferred.make<void>())
  let reads = 0
  const project = Query.define("template-test/project", {
    success: Schema.String,
    fetch: () => Effect.succeed("Project"),
  })
  const count = Query.define("template-test/count", {
    success: Schema.NumberFromString,
    fetch: () =>
      Effect.gen(function* () {
        reads++
        yield* Deferred.await(gate)
        return 42
      }),
  })
  const route = Route.define({
    id: "project",
    query: () => Route.query(project, {}),
    resources: () => ({ count: Route.query(count, {}), second: Route.query(count, {}) }),
  })
  const ready = Page.template(route, (page, ui) => {
    const branches = {
      loading: () => "pending",
      ready: (value: number) => ui.el("strong", {}, value.toFixed(2)),
      error: () => "failed",
    }
    return ui.el(
      "section",
      {},
      page.data,
      ui.stream(page.resources.count, branches),
      ui.stream(page.resources.second, branches),
    )
  })
  const app = WebRouter.define({ router: routerOf([{ path: "/", route }]), pages: { project: { views: { ready } } } })
  const head = "<head><script>const suffix = '</main></body>'</script></head>"
  const trailing = "<script>const example = '</body>'</script></body></html>"
  const marked = shell.replace("<body>", head + "<body>").replace("</body></html>", trailing)
  const handle = served(ServerRouter.handler(app, { cache: testCache }), DocumentShell.layer(marked))
  const response = await Effect.runPromise(Effect.provide(handle(new Request("https://fixture.test/")), headless))
  const reader = response.body!.getReader()
  const decode = new TextDecoder()
  try {
    const first = decode.decode((await reader.read()).value)
    expect(response.status).toBe(200)
    expect(first).toContain(head)
    expect(first.match(/data-router-state="Loading"/g)).toHaveLength(2)
    expect(first).not.toContain("42.00")
    await Effect.runPromise(Deferred.succeed(gate, undefined))
    let tail = ""
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) tail += decode.decode(chunk.value)
    expect(tail.endsWith(trailing)).toBe(true)
    expect(tail.match(/<template data-router-patch=/g)).toHaveLength(2)
    expect(tail.match(/<strong>42\.00<\/strong>/g)).toHaveLength(2)
    expect(tail.match(/<script type="application\/json" data-router-late>/g)).toHaveLength(1)
    expect(tail).toContain('"value":"42"')
    expect(reads).toBe(1)
  } finally {
    await Effect.runPromise(Deferred.succeed(gate, undefined))
    await reader.cancel()
  }
})

it("composes the page, frame and layout and routes reverse-order results to their own regions", async () => {
  const first = Effect.runSync(Deferred.make<void>())
  const second = Effect.runSync(Deferred.make<void>())
  const root = Query.define("nested/title", { success: Schema.String, fetch: () => Effect.succeed("Title") })
  const early = Query.define("nested/early", {
    success: Schema.String,
    fetch: () => Effect.as(Deferred.await(first), "fast <value>"),
  })
  const late = Query.define("nested/late", {
    success: Schema.String,
    error: Schema.String,
    fetch: () => Effect.andThen(Deferred.await(second), Effect.fail("unavailable")),
  })
  const layout = Route.define({
    id: "outer",
    query: () => Route.query(root, {}),
    resources: () => ({ info: Route.query(late, {}) }),
  })
  const page = Route.define({
    id: "detail",
    query: () => Route.query(root, {}),
    resources: () => ({ info: Route.query(early, {}), shared: Route.query(late, {}) }),
  })
  const branches = {
    ready: (value: string) => value,
    loading: () => "pending",
    error: (error: { routeId: string }) => "failed for " + error.routeId,
  }
  const app = WebRouter.define({
    router: routerOf([{ path: "/", layout, index: page }]),
    pages: {
      outer: {
        views: {
          ready: Page.template(layout, (props, ui) =>
            ui.el("div", {}, ui.stream(props.resources.info, branches), ui.el("main", { "data-router-outlet": "" })),
          ),
        },
      },
      detail: {
        views: {
          frame: Page.screen((_, ui) => ui.el("article", {}, ui.el("aside", { "data-router-slot": "" }))),
          ready: Page.template(page, (props, ui) =>
            ui.el(
              "section",
              {},
              props.data,
              ui.stream(props.resources.info, branches),
              ui.stream(props.resources.shared, branches),
            ),
          ),
        },
      },
    },
  })
  const response = await Effect.runPromise(
    Effect.provide(
      served(
        ServerRouter.handler(app, { cache: testCache }),
        DocumentShell.layer(shell),
      )(new Request("https://fixture.test/")),
      headless,
    ),
  )
  const reader = response.body!.getReader()
  const decode = new TextDecoder()
  try {
    const initial = decode.decode((await reader.read()).value)
    expect(initial).toMatch(
      /<main data-router-outlet=""><article [^>]+><aside data-router-slot=""><section [^>]+>Title/,
    )
    expect(initial.match(/data-router-state="Loading"/g)).toHaveLength(3)
    await Effect.runPromise(Deferred.succeed(first, undefined))
    const fast = decode.decode((await reader.read()).value)
    expect(fast).toContain('data-router-patch="page:detail/r0-info"')
    expect(fast).toContain("fast &lt;value&gt;")
    expect(fast).not.toContain("layout:outer")
    await Effect.runPromise(Deferred.succeed(second, undefined))
    const slow = decode.decode((await reader.read()).value)
    expect(slow).toMatch(/data-router-patch="layout:outer\/r0-info"[^>]*>failed for outer</)
    expect(slow).toMatch(/data-router-patch="page:detail\/r0-shared"[^>]*>failed for detail</)
    expect(slow.match(/data-router-late>/g)).toHaveLength(1)
  } finally {
    await Effect.runPromise(Deferred.succeed(first, undefined))
    await Effect.runPromise(Deferred.succeed(second, undefined))
    await reader.cancel()
  }
})

it.effect("writes loading, invalid, not-found and typed error views with the status and props of the request", () =>
  Effect.gen(function* () {
    const gated = Query.define("screens/failed", {
      success: Schema.String,
      error: Schema.String,
      fetch: () => Effect.fail("missing"),
    })
    const failing = Route.define({
      id: "item",
      params: Schema.Struct({ id: Schema.FiniteFromString }),
      query: () => Route.query(gated, {}),
    })
    const client = Route.define({ id: "client", load: () => Effect.succeed("only on the client") })
    const app = WebRouter.define({
      router: routerOf([
        { path: "/items/:id", route: failing },
        { path: "/client", route: client },
      ]),
      pages: {
        item: {
          views: {
            ready: Page.template(failing, (props, ui) => ui.el("p", {}, props.data)),
            error: Page.screen<Page.Props<typeof failing, "error">>((props, ui) =>
              ui.el(
                "p",
                {},
                props.error._tag === "LoadFailed" ? props.error.error : props.error._tag,
                props.retry ? " (retry)" : "",
              ),
            ),
          },
        },
        client: { views: { ready: Page.template(client, (props, ui) => ui.el("p", {}, props.data)) } },
      },
    })
    const handle = served(ServerRouter.handler(app, { cache: testCache }), DocumentShell.layer(shell))
    for (const [path, status, message] of [
      ["/items/1", 422, "missing (retry)"],
      ["/items/oops", 400, "InvalidRouteParams"],
      ["/client", 200, "Loading…"],
      ["/none", 404, "Page not found"],
    ] as const) {
      const response = yield* Effect.provide(handle(new Request("https://fixture.test" + path)), headless)
      const html = yield* Effect.promise(() => response.text())
      expect(response.status).toBe(status)
      expect(html).toContain('"rendered":true')
      expect(html.slice(0, html.indexOf("</main>"))).toContain(message)
    }
  }),
)

it.each(["success", "failure"] as const)(
  "uses the mounted resource's %s codec in a reused template",
  async (outcome) => {
    const gate = Effect.runSync(Deferred.make<void>())
    const title = Query.define("reused-template/title", {
      success: Schema.String,
      fetch: () => Effect.succeed("Title"),
    })
    const positive = Schema.Number.check(Schema.isGreaterThan(0))
    const negative = Schema.Number.check(Schema.isLessThan(0))
    const original = Query.define("reused-template/positive", {
      success: positive,
      error: positive,
      fetch: () => Effect.succeed(4),
    })
    const mounted = Query.define("reused-template/negative", {
      success: negative,
      error: negative,
      fetch: () => Effect.andThen(Deferred.await(gate), outcome === "success" ? Effect.succeed(-4) : Effect.fail(-8)),
    })
    const first = Route.define({
      id: "positive",
      query: () => Route.query(title, {}),
      resources: () => ({ score: Route.query(original, {}) }),
    })
    const second = Route.define({
      id: "negative",
      query: () => Route.query(title, {}),
      resources: () => ({ score: Route.query(mounted, {}) }),
    })
    const ready = Page.template(first, (props, ui) =>
      ui.el(
        "main",
        {},
        ui.stream(props.resources.score, {
          loading: () => "pending",
          ready: (value) => ui.el("b", {}, value),
          error: (error) => ui.el("i", {}, error._tag === "LoadFailed" ? error.error : error._tag),
        }),
      ),
    )
    const app = WebRouter.define({
      router: routerOf([
        { path: "/first", route: first },
        { path: "/second", route: second },
      ]),
      pages: { positive: { views: { ready } }, negative: { views: { ready } } },
    })
    const handle = served(ServerRouter.handler(app, { cache: testCache }), DocumentShell.layer(shell))
    try {
      const response = await Effect.runPromise(
        handle(new Request("https://fixture.test/second")).pipe(Effect.provide(headless)),
      )
      await Effect.runPromise(Deferred.succeed(gate, undefined))
      const html = await response.text()
      expect(response.status).toBe(200)
      expect(html).toContain("pending")
      expect(html).toContain(outcome === "success" ? "<b>-4</b>" : "<i>-8</i>")
    } finally {
      await Effect.runPromise(Deferred.succeed(gate, undefined))
    }
  },
)

it.effect("checks a shared streamed failure against the error schema of each region", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>()
    const title = Query.define("region-contracts/title", {
      success: Schema.String,
      fetch: () => Effect.succeed("Title"),
    })
    const source = Query.define("region-contracts/shared", {
      success: Schema.String,
      error: Schema.String,
      fetch: () => Effect.andThen(Deferred.await(gate), Effect.fail("offline")),
    })
    const other = Query.define("region-contracts/shared", {
      success: Schema.String,
      error: Schema.Number,
      fetch: () => Effect.die("should share the original fetch"),
    })
    const route = Route.define({
      id: "detail",
      query: () => Route.query(title, {}),
      resources: () => ({ text: Route.query(source, {}), count: Route.query(other, {}) }),
    })
    const ready = Page.template(route, ({ resources }, ui) =>
      ui.el(
        "article",
        {},
        ui.stream(resources.text, {
          loading: () => "waiting",
          ready: (value) => value,
          error: (error) => (error._tag === "LoadFailed" ? error.error.toUpperCase() : error._tag),
        }),
        ui.stream(resources.count, {
          loading: () => "waiting",
          ready: (value) => value,
          error: (error) => (error._tag === "LoadFailed" ? error.error.toFixed(2) : error._tag),
        }),
      ),
    )
    const app = WebRouter.define({ router: routerOf([{ path: "/", route }]), pages: { detail: { views: { ready } } } })
    const handle = served(ServerRouter.handler(app, { cache: testCache }), DocumentShell.layer(shell))
    const response = yield* Effect.provide(handle(new Request("https://fixture.test/")), headless)
    yield* Deferred.succeed(gate, undefined)
    const html = yield* Effect.promise(() => response.text())
    expect(html).toMatch(/data-router-patch="page:detail\/r0-text"[^>]*>OFFLINE</)
    expect(html).toMatch(/data-router-patch="page:detail\/r0-count"[^>]*>LoadDefect</)
  }),
)

it("renders the same resource value it encoded if a concurrent write lands during serialization", async () => {
  const encoding = Effect.runSync(Deferred.make<void>())
  const resume = Effect.runSync(Deferred.make<void>())
  const schema = Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform((s) => s),
      encode: SchemaGetter.transformEffect((s) =>
        Effect.gen(function* () {
          // Pause the snapshot being serialized. The replacement may also be encoded for storage.
          if (s === "original") {
            yield* Deferred.succeed(encoding, undefined)
            yield* Deferred.await(resume)
          }
          return s
        }),
      ),
    }),
  )
  const title = Query.define("snapshot/title", { success: Schema.String, fetch: () => Effect.succeed("Title") })
  const detail = Query.define("snapshot/detail", { success: schema, fetch: () => Effect.die("already in the store") })
  const key = detail.keyOf({})!
  const options = { lifetime: { freshFor: 60_000, usableFor: null } }
  const route = Route.define({
    id: "snapshot",
    query: () => Route.query(title, {}),
    resources: () => ({ detail: Route.query(detail, {}) }),
  })
  const ready = Page.template(route, (props, ui) =>
    ui.el(
      "article",
      {},
      ui.stream(props.resources.detail, {
        loading: () => "pending",
        ready: (value) => ui.el("strong", {}, value),
        error: () => "failed",
      }),
    ),
  )
  const app = WebRouter.define({ router: routerOf([{ path: "/", route }]), pages: { snapshot: { views: { ready } } } })
  let store: Store.StoreShape
  const handle = served(
    ServerRouter.handler(app, {
      cache: memoryCache,
      requestLayer: () =>
        Layer.effectDiscard(
          Effect.gen(function* () {
            store = yield* Store.Store
            yield* store.adopt(key, "original", { ...options, builtFrom: ["snapshot/original-input"] })
          }),
        ),
    }),
    DocumentShell.layer(shell),
  )
  const response = Effect.runPromise(Effect.provide(handle(new Request("https://fixture.test/")), headless))
  try {
    await Effect.runPromise(Deferred.await(encoding))
    await Effect.runPromise(store!.adopt(key, "replacement", { ...options, builtFrom: ["snapshot/replacement-input"] }))
  } finally {
    await Effect.runPromise(Deferred.succeed(resume, undefined))
  }
  const html = await (await response).text()
  expect(html).toContain("<strong>original</strong>")
  expect(html).toContain('"value":"original"')
  expect(html).toContain('"builtFrom":["snapshot/original-input"]')
  expect(html).not.toContain("replacement")
})

it.effect("signals a deliberate omission without a value or a patch and leaves actual defects to end-of-stream", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>()
    const root = Query.define("skip/title", { success: Schema.String, fetch: () => Effect.succeed("Title") })
    const uncacheable = Query.define("skip/private", {
      success: Schema.String,
      fetch: (_, { respond }) =>
        Effect.gen(function* () {
          yield* Deferred.await(gate)
          respond(new Headers({ "cache-control": "no-store" }))
          return "only-for-current-reader"
        }),
    })
    const unencodable = Query.define("skip/invalid", {
      success: Schema.String.check(Schema.isStartingWith("valid-")),
      fetch: () => Effect.as(Deferred.await(gate), "invalid-for-wire"),
    })
    const page = Route.define({
      id: "restricted",
      query: () => Route.query(root, {}),
      resources: () => ({ private: Route.query(uncacheable, {}), invalid: Route.query(unencodable, {}) }),
    })
    const ready = Page.template(page, (props, ui) => {
      const branches = { ready: (value: string) => value, loading: () => "pending", error: () => "failed" }
      return ui.el(
        "div",
        {},
        ui.stream(props.resources.private, branches),
        ui.stream(props.resources.invalid, branches),
      )
    })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: { restricted: { views: { ready } } },
    })
    const response = yield* Effect.provide(
      served(
        ServerRouter.handler(app, { cache: memoryCache }),
        DocumentShell.layer(shell),
      )(new Request("https://fixture.test/")),
      headless,
    )
    yield* Deferred.succeed(gate, undefined)
    const html = yield* Effect.promise(() => response.text())
    expect(html.match(/data-router-state="Loading"/g)).toHaveLength(2)
    expect(html).not.toContain("only-for-current-reader")
    expect(html).not.toContain("invalid-for-wire")
    expect(html).not.toContain("<template data-router-patch")
    expect(html.match(/type="application\/json" data-router-late/g)).toHaveLength(1)
    expect(html).toContain('"result":{"_tag":"Omitted","reason":"no-store"}')
  }),
)

it.effect("renders the public defect from hydration and logs the original server cause", () =>
  Effect.gen(function* () {
    const diagnostic = "provider-specific diagnostic"
    const broken = Query.define("defect/details", {
      success: Schema.String,
      fetch: () => Effect.die(new Error(diagnostic)),
    })
    const page = Route.define({ id: "broken", query: () => Route.query(broken, {}) })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: {
        broken: {
          views: {
            ready: Page.template(page, (props, ui) => ui.el("p", {}, props.data)),
            error: Page.screen<Page.Props<typeof page, "error">>(({ error }, ui) =>
              ui.el("p", {}, error._tag === "LoadDefect" ? Cause.pretty(error.cause) : error.message),
            ),
          },
        },
      },
    })
    const diagnostics: string[] = []
    const logger = Logger.make(({ cause }) => diagnostics.push(Cause.pretty(cause)))
    const handle = served(ServerRouter.handler(app, { cache: testCache }), DocumentShell.layer(shell))
    const response = yield* Effect.provide(
      handle(new Request("https://fixture.test/")).pipe(Effect.provide(Logger.layer([logger]))),
      headless,
    )
    const html = yield* Effect.promise(() => response.text())
    expect(response.status).toBe(500)
    expect(html).toContain("The server could not load this screen.")
    expect(html).toContain('"result":{"_tag":"Defect"}')
    expect(html).not.toContain(diagnostic)
    expect(diagnostics.join("\n")).toContain(diagnostic)
  }),
)
