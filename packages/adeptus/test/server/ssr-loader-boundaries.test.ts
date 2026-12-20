import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { expect, expectTypeOf, it } from "@effect/vitest"
import { Journal, Query, Replay, Route, Router, type ErrorOf } from "../../src"
import * as Navigation from "../../src/navigation"
import { DataKey, RunId } from "../../src/core/Ids"
import { ServerRouter } from "../../src/server"
import { ServerPayload, serializePayload } from "../../src/internal"
import { Page, WebRouter } from "../../src/web"
import { memoryCache, storeLayer } from "../support/defaults"
import { headless } from "../support/headless"
import { payloadText } from "../support/html"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

const url = "https://ssr.test/"
const shell = DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>")
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))

const detail = "internal-diagnostic"
it.effect.each([
  { kind: "private", failure: Effect.fail({ code: "", detail }), results: [{ _tag: "Defect" }] },
  {
    kind: "encoded",
    failure: Effect.fail({ code: "missing", detail }),
    results: [{ _tag: "Failure", error: { code: "missing" } }],
  },
  { kind: "defect", failure: Effect.die(new Error(detail)), results: [{ _tag: "Defect" }] },
])("ships only public metadata about loader failures ($kind)", ({ failure, results }) =>
  Effect.gen(function* () {
    const journal = yield* Journal.make()
    const page = Route.define({
      id: "page",
      ssr: true,
      load: { success: Schema.String, error: Schema.Struct({ code: Schema.NonEmptyString }), run: () => failure },
    })
    const site = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: {
        page: { views: { ready: Page.template(page, (_, ui) => ui.el("p", {}, "unreachable")) } },
      },
    })
    const handle = served(ServerRouter.handler(site, { includeJournal: true }), shell)
    const response = yield* handle(new Request(url)).pipe(
      Effect.provide(headless),
      Effect.provideService(Journal.RouterJournal, journal),
    )
    const text = payloadText(yield* Effect.promise(() => response.text()))
    const payload = decode(text)
    expect(text).not.toContain(detail)
    expect(payload.journal).toContainEqual(
      expect.objectContaining({ _tag: "LoaderEnded", origin: "server", outcome: "failure" }),
    )
    expect(yield* journal.events).toContainEqual(
      expect.objectContaining({ _tag: "LoaderEnded", cause: expect.any(Array) }),
    )
    expect(payload.entries.map(({ result }) => result)).toEqual(results)
  }),
)

it.effect("uses the public error codec for domain failures and sends redirects as HTTP", () =>
  Effect.gen(function* () {
    const failure = { success: Schema.Never, error: Schema.String }
    // @ts-expect-error The declared failure codec must agree with the loader.
    Route.define({ id: "invalid", ssr: true, load: { ...failure, run: () => Effect.fail(42) } })
    const page = Route.define({
      id: "page",
      ssr: true,
      load: {
        success: Schema.Never,
        error: Schema.String,
        run: ({ url }) =>
          Effect.gen(function* () {
            if (url.search) return yield* Route.redirect("/other")
            return yield* Effect.fail("missing")
          }),
      },
    })
    expectTypeOf<ErrorOf<typeof page>>().toEqualTypeOf<string>()
    const site = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: {
        page: { views: { ready: Page.template(page, (_, ui) => ui.el("p", {}, "unreachable")) } },
      },
    })
    const handle = served(ServerRouter.handler(site, { includeJournal: true }), shell)
    const request = (search: string) => handle(new Request(url + search)).pipe(Effect.provide(headless))
    const redirect = yield* request("?redirect")
    expect(redirect.status).toBe(302)
    expect(redirect.headers.get("location")).toBe(url + "other")
    const failed = yield* request("")
    const payload = decode(payloadText(yield* Effect.promise(() => failed.text())))
    expect(payload.entries[0]?.result).toEqual({ _tag: "Failure", error: "missing" })
  }),
)

it("keeps app values, private keys, service names and trace fields out of an SSR timeline", () => {
  const secret = "private-value"
  const privateKey = DataKey.make(secret)
  const publicKey = DataKey.make("public")
  const fields = {
    route: "page",
    at: 1,
    traceId: secret,
    spanId: secret,
    operationId: secret,
    parentIds: [secret + "-parent"],
  }
  const text = serializePayload({
    href: "/",
    identity: "",
    status: 200,
    screen: "Ready",
    rendered: true,
    routeId: "page",
    render: "r",
    entries: [],
    pending: [{ key: publicKey, query: "detail" }],
    journal: [
      { ...fields, seq: 1, _tag: "LoaderStarted", key: privateKey },
      { ...fields, seq: 2, _tag: "LoaderEnded", key: privateKey, data: secret, outcome: "success", millis: 42 },
      { ...fields, seq: 3, _tag: "ScopeChanged", action: "opened", services: [secret] },
      { ...fields, seq: 4, _tag: "GuardEvaluated", href: "/", outcome: "redirect", target: secret },
      {
        ...fields,
        seq: 5,
        _tag: "CacheHit",
        stale: false,
        key: publicKey,
        data: secret,
        seed: { query: secret, lifetime: { freshFor: 10, usableFor: null } },
      },
      {
        ...fields,
        seq: 6,
        _tag: "ActionRun",
        run: RunId.make(1),
        status: "pending",
        intent: "save",
        href: "/",
        fields: { password: secret },
      },
    ],
  })
  expect(text).not.toContain(secret)
  const events = Journal.decodeShipped(decode(text).journal ?? [])
  const start = events.find((e) => e._tag === "LoaderStarted")
  expect(start?.operationId).toEqual(expect.any(String))
  expect(start?.parentIds).toHaveLength(1)
  expect(start?.parentIds).not.toContain(start?.operationId)
  expect(Journal.causalChain(events, start!)).toHaveLength(5)
  expect(events).toContainEqual(expect.objectContaining({ _tag: "LoaderEnded", key: start?.key, millis: 42 }))
  expect(events).toContainEqual(expect.objectContaining({ _tag: "CacheHit", key: "public" }))
})

it.effect("adopts an SSR Effect loader in memory while persisting only the query", () =>
  Effect.gen(function* () {
    let reads = 0
    const layout = Route.define({
      id: "parent",
      ssr: true,
      load: {
        success: Schema.String,
        key: () => "parent",
        run: () =>
          Effect.sync(() => {
            reads++
            return "memory-only-value"
          }),
      },
    })
    const name = Query.define("ssr-boundaries/name", {
      success: Schema.String,
      staleTime: "1 minute",
      fetch: () => Effect.succeed("durable-value"),
    })
    const child = Route.define({ id: "child", query: () => Route.query(name, {}) })
    const site = WebRouter.define({
      router: routerOf([{ path: "/", layout, index: child }]),
      pages: {
        parent: { views: { ready: Page.template(layout, (_, ui) => ui.el("section", { "data-router-outlet": "" })) } },
        child: { views: { ready: Page.template(child, (p, ui) => ui.el("h1", {}, p.data)) } },
      },
    })
    const handle = served(ServerRouter.handler(site, { cache: memoryCache }), shell)
    const response = yield* handle(new Request(url)).pipe(Effect.provide(headless))
    const hydrate = decode(payloadText(yield* Effect.promise(() => response.text())))
    expect(hydrate.entries).toHaveLength(2)
    yield* Effect.gen(function* () {
      const journal = yield* Journal.make()
      const router = yield* Router.make({ routes: site.tree, hydrate }).pipe(
        Effect.provideService(Journal.RouterJournal, journal),
      )
      yield* router.firstScreen
      const replay = yield* Replay.initial({ start: "/", events: yield* journal.events }, "test")
      expect(replay.hydrate.entries.map((entry) => entry.result)).toEqual(
        expect.arrayContaining([
          { _tag: "Success", value: "memory-only-value" },
          { _tag: "Success", value: "durable-value" },
        ]),
      )
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", layouts: [{ data: "memory-only-value" }] })
      expect(reads).toBe(1)
      const kv = yield* KeyValueStore.KeyValueStore
      const rows = yield* Effect.forEach(yield* kv.keys, (key) => kv.get(key))
      expect(rows.some((row) => row?.includes("durable-value"))).toBe(true)
      expect(rows.some((row) => row?.includes("memory-only-value"))).toBe(false)
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          headless,
          Navigation.layerMemory(url),
          storeLayer.pipe(Layer.provideMerge(KeyValueStore.layerMemory)),
        ),
      ),
    )
  }),
)

it.effect("checks once before a server load and reuses the decision without reporting a branch scope", () =>
  Effect.gen(function* () {
    const order: string[] = []
    const page = Route.define({
      id: "checked",
      ssr: true,
      guard: () =>
        Effect.sync(() => {
          order.push("check")
        }),
      load: {
        success: Schema.String,
        run: () =>
          Effect.sync(() => {
            order.push("load")
            return "ready"
          }),
      },
    })
    const site = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: {
        checked: { views: { ready: Page.template(page, ({ data }, ui) => ui.el("p", {}, data)) } },
      },
    })
    const handle = served(ServerRouter.handler(site, { includeJournal: true }), shell)
    const response = yield* handle(new Request(url)).pipe(Effect.provide(headless))
    const payload = decode(payloadText(yield* Effect.promise(() => response.text())))
    expect(payload.screen).toBe("Ready")
    expect(order).toEqual(["check", "load"])
    const events = Journal.decodeShipped(payload.journal ?? [])
    expect(events.filter((event) => event._tag === "GuardEvaluated")).toMatchObject([
      { route: "checked", outcome: "reused" },
    ])
    expect(events.some((event) => event._tag === "ScopeChanged")).toBe(false)
  }),
)
