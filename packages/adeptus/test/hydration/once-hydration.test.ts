// One-shot hydration: the no-store answers a server's render drew the first screen with
// answer that screen's first decision, once, and nothing of them is kept.
import { Deferred, Effect, Fiber, Layer, Option, Schema, SchemaGetter, Scope, Stream, SubscriptionRef } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { afterEach, describe, expect, it } from "@effect/vitest"
import { Query, Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { LateEntry, ServerPayload } from "../../src/internal"
import { Page, WebRouter } from "../../src/web"
import { payloadText } from "../support/html"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { memoryCache, testCache } from "../support/defaults"
import * as Caches from "../../src/cache"
import { drawsNothing, headless, type Drawing } from "../support/headless"

// Who asked, and for which product: the server's render and the browser apart.
const calls = { server: [] as Array<string>, client: [] as Array<string> }
let side: "server" | "client" = "server"
let cacheControl = "private, no-store"
// A decoder the test can hold on the client: set to a barrier to suspend it.
let holdDecode: Option.Option<{
  readonly entered: Deferred.Deferred<void>
  readonly release: Deferred.Deferred<void>
}> = Option.none()
let failClient = false

const Name = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((name) =>
      Option.match(holdDecode, {
        onNone: () => Effect.succeed(name),
        onSome: ({ entered, release }) =>
          Effect.andThen(Deferred.succeed(entered, undefined), Effect.as(Deferred.await(release), name)),
      }),
    ),
    encode: SchemaGetter.transform((name) => name),
  }),
)
const Product = Schema.Struct({ slug: Schema.String, name: Name, n: Schema.Number })

const productQ = Query.define("once/core/product", {
  args: { slug: Schema.String },
  success: Product,
  freshness: "http",
  fetch: ({ slug }, ctx) =>
    Effect.gen(function* () {
      yield* Effect.sleep("2 millis")
      calls[side].push(slug)
      ctx.respond(new Headers({ "cache-control": cacheControl }))
      return { slug, name: `Product ${slug}`, n: calls[side].length }
    }),
})
// Answers at once, a new value each read: two levels that read it one after the other
// get two answers.
let syncReads = 0
const syncQ = Query.define("once/core/sync", {
  args: { slug: Schema.String },
  success: Schema.Struct({ slug: Schema.String, n: Schema.Number }),
  freshness: "http",
  fetch: ({ slug }, ctx) =>
    Effect.sync(() => {
      calls[side].push(`sync:${slug}`)
      ctx.respond(new Headers({ "cache-control": "private, no-store" }))
      return { slug, n: ++syncReads }
    }),
})
// A layout the client may fail to load.
const shellQ = Query.define("once/core/shell", {
  args: { slug: Schema.String },
  success: Schema.String,
  error: Schema.String,
  freshness: "http",
  fetch: ({ slug }, ctx) =>
    Effect.gen(function* () {
      calls[side].push(`shell:${slug}`)
      ctx.respond(new Headers({ "cache-control": "private, no-store" }))
      if (side === "client" && failClient) return yield* Effect.fail("down")
      return `shell ${slug}`
    }),
})

// Cacheable, and answered at once: fresh when the server draws the screen.
const extraQ = Query.define("once/core/extra", {
  args: { slug: Schema.String },
  success: Schema.String,
  freshness: "http",
  fetch: ({ slug }, ctx) =>
    Effect.sync(() => {
      calls[side].push(`extra:${slug}`)
      ctx.respond(new Headers({ "cache-control": "private, max-age=60" }))
      return `extra ${slug}`
    }),
})

const slug = Schema.Struct({ slug: Schema.String })
let redirectA = false
const product = Route.define({
  id: "product",
  params: slug,
  persist: true,
  guard: ({ url }) =>
    Effect.asVoid(Effect.when(Route.redirect("/p/b"), Effect.succeed(redirectA && url.pathname === "/p/a"))),
  query: ({ params }) => Route.query(productQ, params),
})
const scene = Route.define({ id: "scene", params: slug, query: ({ params }) => Route.query(productQ, params) })
const sceneIndex = Route.define({
  id: "sceneIndex",
  params: slug,
  query: ({ params }) => Route.query(productQ, params),
})
const twice = Route.define({ id: "twice", params: slug, query: ({ params }) => Route.query(syncQ, params) })
const twiceIndex = Route.define({ id: "twiceIndex", params: slug, query: ({ params }) => Route.query(syncQ, params) })
const framed = Route.define({ id: "framed", params: slug, query: ({ params }) => Route.query(shellQ, params) })
const framedIndex = Route.define({
  id: "framedIndex",
  params: slug,
  query: ({ params }) => Route.query(productQ, params),
})

const withResources = Route.define({
  id: "withResources",
  params: slug,
  query: ({ params }) => Route.query(productQ, params),
  resources: ({ params }) => ({ same: Route.query(productQ, params), extra: Route.query(extraQ, params) }),
})

const tree = [
  { path: "/r/:slug", route: withResources },
  { path: "/p/:slug", route: product },
  { path: "/s/:slug", layout: scene, index: sceneIndex },
  { path: "/x/:slug", layout: twice, index: twiceIndex },
  { path: "/f/:slug", layout: framed, index: framedIndex },
] as const
const outlet = (ui: Page.TemplateUI) => ui.el("main", { "data-router-outlet": "" })
const app = WebRouter.define({
  router: routerOf(tree),
  pages: {
    product: { views: { ready: Page.template(product, (p, ui) => ui.el("h1", {}, p.data.name)) } },
    scene: {
      views: { ready: Page.template(scene, (p, ui) => ui.el("div", {}, ui.el("header", {}, p.data.name), outlet(ui))) },
    },
    sceneIndex: { views: { ready: Page.template(sceneIndex, (p, ui) => ui.el("h1", {}, p.data.name)) } },
    twice: {
      views: {
        ready: Page.template(twice, (p, ui) => ui.el("div", {}, ui.el("header", {}, String(p.data.n)), outlet(ui))),
      },
    },
    twiceIndex: { views: { ready: Page.template(twiceIndex, (p, ui) => ui.el("h1", {}, String(p.data.n))) } },
    framed: {
      views: { ready: Page.template(framed, (p, ui) => ui.el("div", {}, ui.el("header", {}, p.data), outlet(ui))) },
    },
    framedIndex: { views: { ready: Page.template(framedIndex, (p, ui) => ui.el("h1", {}, p.data.name)) } },
    withResources: { views: { ready: Page.template(withResources, (p, ui) => ui.el("h1", {}, p.data.name)) } },
  },
})

const template = '<!doctype html><html><body><div id="host"><!--router-view--></div><!--router-tail--></body></html>'
const handle = served(ServerRouter.handler(app, { cache: testCache }), DocumentShell.layer(template))
/** The same server, keeping what it reads: what ships the entry protocol for a cacheable answer. */
const handleCached = served(ServerRouter.handler(app, { cache: memoryCache }), DocumentShell.layer(template))

/** The server's render of an address: its HTML and its payload. */
const render = (path: string, server = handle) =>
  Effect.gen(function* () {
    side = "server"
    const response = yield* Effect.provide(server(new Request(`https://app.test${path}`)), headless)
    const html = yield* Effect.promise(() => response.text())
    side = "client"
    return { html, payload: Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(payloadText(html)) }
  })

/** What `WebRouter.layer` hands the router of a payload it took. */
const hydrateOf = (payload: ServerPayload, initialData = payload.initialData) => ({
  identity: payload.identity,
  entries: payload.entries,
  render: payload.render,
  pending: payload.pending,
  ...(initialData ? { initialData } : {}),
})

const services = Layer.mergeAll(headless, Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory)))
const run = <A>(
  body: Effect.Effect<
    A,
    unknown,
    Scope.Scope | Session.SessionIdentity | Drawing | KeyValueStore.KeyValueStore | Persistence.Persistence
  >,
) => body.pipe(Effect.scoped, Effect.provide(services))

/** A client router over a history at `at`, with a store of its own over the storage provided. */
const client = Effect.fnUntraced(function* (
  at: string,
  hydrate: (ReturnType<typeof hydrateOf> & { readonly late?: Stream.Stream<LateEntry> }) | undefined,
  options: { readonly state?: unknown; readonly store?: Store.StoreShape } = {},
) {
  side = "client"
  const memory = yield* Navigation.makeMemory(`https://app.test${at}`, { state: options.state })
  const store = options.store ?? (yield* Caches.make)
  const router = yield* Router.make({ routes: app.tree, ...(hydrate ? { hydrate } : {}) }).pipe(
    Effect.provideService(Navigation.Navigation, memory.backend),
    Store.provide(store),
  )
  return { memory, store, router }
})

const keyOf = (slug: string) => productQ.keyOf({ slug })!

afterEach(() => {
  calls.server.length = 0
  calls.client.length = 0
  cacheControl = "private, no-store"
  holdDecode = Option.none()
  failClient = false
  redirectA = false
  syncReads = 0
})

describe("the server ships what it drew a no-store screen with", () => {
  it.live("as one-shot data, not as a store entry", () =>
    run(
      Effect.gen(function* () {
        const { html, payload } = yield* render("/p/a")
        expect(html).toContain("Product a")
        expect(calls.server).toEqual(["a"])
        expect(payload).toMatchObject({ screen: "Ready", rendered: true })
        expect(payload.entries.map((entry) => entry.key)).not.toContain(keyOf("a"))
        expect(payload.initialData).toEqual([
          { key: keyOf("a"), query: "once/core/product", value: { slug: "a", name: "Product a", n: 1 } },
        ])
      }),
    ),
  )

  it.live("a cacheable screen keeps the entry protocol, and ships no one-shot data", () =>
    run(
      Effect.gen(function* () {
        cacheControl = "private, max-age=60"
        const { payload } = yield* render("/p/a", handleCached)
        expect(payload.entries.map((entry) => entry.key)).toContain(keyOf("a"))
        expect(payload.initialData).toBeUndefined()
      }),
    ),
  )

  it.live("a layout and its page that shared one read get one datum", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/s/a")
        expect(calls.server).toEqual(["a"])
        expect(payload.initialData).toHaveLength(1)
      }),
    ),
  )

  it.live("a key two levels read with different answers is left out", () =>
    run(
      Effect.gen(function* () {
        const { html, payload } = yield* render("/x/a")
        expect(calls.server).toEqual(["sync:a", "sync:a"])
        expect(html).toContain("<h1")
        expect(payload.initialData ?? []).toEqual([])
        const { router } = yield* client("/x/a", hydrateOf(payload))
        yield* router.firstScreen
        expect(calls.client.length).toBeGreaterThan(0)
        expect(router.snapshot().screen._tag).toBe("Ready")
      }),
    ),
  )
})

describe("the browser answers the first decision with it, once", () => {
  it.live("opening A: no read in the browser, Ready from the start, and nothing of it kept", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        const { memory, store, router } = yield* client("/p/a", hydrateOf(payload))
        // The router waited for the first screen: the outlet's first drawing is this one.
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: { slug: "a", n: 1 } })
        yield* router.firstScreen
        yield* Effect.sleep("20 millis")
        expect(calls.client).toEqual([])
        expect(Option.isNone(store.peek(keyOf("a")))).toBe(true)
        expect(yield* store.holds(keyOf("a"), Product)).toBe(false)
        expect(memory.state() ?? {}).not.toHaveProperty(["adeptus", "data"])
      }),
    ),
  )

  it.live("a layout and its page read the one answer", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/s/a")
        const { router } = yield* client("/s/a", hydrateOf(payload))
        yield* router.firstScreen
        const screen = router.snapshot().screen
        expect(calls.client).toEqual([])
        expect(screen).toMatchObject({ _tag: "Ready", data: { slug: "a" }, layouts: [{ data: { slug: "a" } }] })
      }),
    ),
  )

  it.live("A, then B, then A by link: the browser asks for B and for A", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        const { router } = yield* client("/p/a", hydrateOf(payload))
        yield* router.firstScreen
        yield* router.navigate("/p/b")
        yield* router.navigate("/p/a")
        expect(calls.server).toEqual(["a"])
        expect(calls.client).toEqual(["b", "a"])
        // What the API has just answered, not what the server drew.
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: { slug: "a", n: 2 } })
      }),
    ),
  )

  it.live("A, then B, then Back: A is asked for again, its history entry holds nothing of it", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        const { memory, router } = yield* client("/p/a", hydrateOf(payload))
        yield* router.firstScreen
        yield* router.navigate("/p/b")
        yield* router.back
        yield* Stream.runHead(
          Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" && screen.href === "/p/a"),
        )
        expect(calls.client).toEqual(["b", "a"])
        expect(memory.state() ?? {}).not.toHaveProperty(["adeptus", "data"])
      }),
    ),
  )

  it.live("a second router over the same payload, without it, asks the network", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        const first = yield* client("/p/a", hydrateOf(payload))
        yield* first.router.firstScreen
        // What WebRouter hands a router that did not take the one-shot data: the rest.
        const second = yield* client("/p/a", hydrateOf(payload, []))
        yield* second.router.firstScreen
        expect(calls.client).toEqual(["a"])
      }),
    ),
  )

  it.live("another session's render is not taken", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        const { router } = yield* client("/p/a", { ...hydrateOf(payload), identity: "alice" })
        yield* router.firstScreen
        expect(calls.client).toEqual(["a"])
      }),
    ),
  )

  it.live("an answer that does not decode is loaded as any other", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        const { router } = yield* client(
          "/p/a",
          hydrateOf(payload, [{ key: keyOf("a"), query: "once/core/product", value: { slug: 1 } }]),
        )
        yield* router.firstScreen
        expect(calls.client).toEqual(["a"])
        expect(router.snapshot().screen._tag).toBe("Ready")
      }),
    ),
  )

  it.live("a first decision that redirects lets it go: A is asked for when it is visited", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        redirectA = true
        const { router } = yield* client("/p/a", hydrateOf(payload))
        yield* Stream.runHead(
          Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" && screen.href === "/p/b"),
        )
        redirectA = false
        yield* router.navigate("/p/a")
        expect(calls.client).toEqual(["b", "a"])
      }),
    ),
  )

  it.live("a first decision that fails lets it go: its retry asks for every level", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/f/a")
        expect(payload.initialData?.map((datum) => datum.query).sort()).toEqual([
          "once/core/product",
          "once/core/shell",
        ])
        failClient = true
        // The layout's answer did not come (the page's did): the layout loads, and fails.
        const { router } = yield* client(
          "/f/a",
          hydrateOf(
            payload,
            payload.initialData?.filter((datum) => datum.query !== "once/core/shell"),
          ),
        )
        yield* router.firstScreen
        expect(router.snapshot().screen._tag).toBe("Failed")
        expect(calls.client).toEqual(["shell:a"])
        failClient = false
        yield* router.reload
        yield* Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready"))
        expect(calls.client).toEqual(["shell:a", "shell:a", "a"])
      }),
    ),
  )
})

describe("the resources of a screen drawn with one-shot data", () => {
  it.live("adopts a page's own resource when its layout uses the same one-shot datum", () =>
    run(
      Effect.gen(function* () {
        const page = Route.define({
          id: "productPage",
          params: slug,
          query: ({ params }) => Route.query(productQ, params),
          resources: ({ data }) => ({ extra: Route.query(extraQ, { slug: data.slug }) }),
        })
        const key = extraQ.keyOf({ slug: "a" })!
        const store = yield* Caches.make
        const memory = yield* Navigation.makeMemory("https://app.test/s/a")
        const router = yield* Router.make({
          routes: Route.tree([{ path: "/s/:slug", layout: scene, index: page }]),
          hydrate: {
            identity: "",
            initialData: [
              { key: keyOf("a"), query: "once/core/product", value: { slug: "a", name: "From render", n: 1 } },
            ],
            entries: [
              {
                key,
                query: "once/core/extra",
                lifetime: { freshFor: 60_000, usableFor: null },
                result: { _tag: "Success", value: "extra from render" },
              },
            ],
          },
        }).pipe(Effect.provideService(Navigation.Navigation, memory.backend), Store.provide(store))
        yield* router.firstScreen
        expect(router.snapshot().screen).toMatchObject({
          _tag: "Ready",
          data: { name: "From render" },
          layouts: [{ data: { name: "From render" } }],
          resources: { extra: { _tag: "Ready", value: "extra from render" } },
        })
        expect(calls.client).toEqual([])
        expect(Option.isNone(store.peek(keyOf("a")))).toBe(true)
        expect(Option.getOrThrow(store.peek(key)).data).toBe("extra from render")
      }),
    ),
  )

  it.live("one under the page's key keeps its own cycle; a cacheable one of another key is adopted", () =>
    run(
      Effect.gen(function* () {
        const { html, payload } = yield* render("/r/a")
        expect(payload.initialData?.map((datum) => datum.key)).toEqual([keyOf("a")])
        // Both resources go by the streaming protocol: the page's one-shot data is not theirs.
        expect(payload.pending.map((entry) => entry.key).sort()).toEqual(
          [extraQ.keyOf({ slug: "a" })!, keyOf("a")].sort(),
        )
        // Only the cacheable resource carries a value. The other releases its own reservation.
        const late = [...html.matchAll(/<script type="application\/json" data-router-late>(.*?)<\/script>/g)].map(
          ([, text]) => Schema.decodeUnknownSync(Schema.fromJsonString(LateEntry))(text),
        )
        expect(late).toHaveLength(2)
        expect(late.find(({ entry }) => entry.key === keyOf("a"))?.entry.result).toEqual({
          _tag: "Omitted",
          reason: "no-store",
        })
        expect(late.find(({ entry }) => entry.key === extraQ.keyOf({ slug: "a" }))?.entry.result).toEqual({
          _tag: "Success",
          value: "extra a",
        })
        const { router, store } = yield* client("/r/a", { ...hydrateOf(payload), late: Stream.fromIterable(late) })
        yield* router.firstScreen
        yield* Stream.runHead(
          Stream.filter(
            router.changes,
            ({ screen }) =>
              screen._tag === "Ready" && Object.values(screen.resources).every((resource) => resource._tag === "Ready"),
          ),
        )
        // The page's data came with the document; its resource of the same key asked for itself.
        expect(calls.client).toEqual(["a"])
        expect(router.snapshot().screen).toMatchObject({
          resources: { same: { _tag: "Ready" }, extra: { _tag: "Ready", value: "extra a" } },
        })
        expect(Option.getOrNull(store.peek(extraQ.keyOf({ slug: "a" })!))?.data).toBe("extra a")
      }),
    ),
  )
})

describe("a session that changes while the first screen is being had", () => {
  it.live("lets the render's answer go: the new session's screen is loaded for it", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        holdDecode = Option.some({ entered, release })
        const session = yield* SubscriptionRef.make("")
        const making = yield* Effect.forkChild(
          client("/p/a", hydrateOf(payload)).pipe(Effect.provide(Layer.merge(Session.fromRef(session), drawsNothing))),
        )
        yield* Deferred.await(entered)
        holdDecode = Option.none()
        yield* SubscriptionRef.set(session, "bob")
        yield* Deferred.succeed(release, undefined)
        const { router } = yield* Fiber.join(making)
        // Not drawn from the render's answer: loaded, for the session there is now.
        expect(router.snapshot().screen._tag).toBe("Loading")
        yield* Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready"))
        expect(calls.client).toContain("a")
      }),
    ),
  )
})

describe("an older copy the browser held never wins over the server's answer", () => {
  it.live("a cacheable copy in the store and its storage is revoked: not drawn, and not read the next time", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        const store = yield* Caches.make
        yield* store.adopt(
          keyOf("a"),
          { slug: "a", name: "Old a", n: 0 },
          { lifetime: { freshFor: 600_000, usableFor: null }, schema: Product },
        )
        const { router } = yield* client("/p/a", hydrateOf(payload), { store })
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: { name: "Product a", n: 1 } })
        expect(Option.isNone(store.peek(keyOf("a")))).toBe(true)
        expect(yield* store.holds(keyOf("a"), Product)).toBe(false)
        yield* router.navigate("/p/b")
        yield* router.navigate("/p/a")
        expect(calls.client).toEqual(["b", "a"])
        expect(router.snapshot().screen).toMatchObject({ data: { name: "Product a", n: 2 } })
      }),
    ),
  )

  it.live("a history entry's snapshot of A is not seeded, and does not come back after the commit", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        const store = yield* Caches.make
        yield* store.adopt(
          keyOf("a"),
          { slug: "a", name: "Old a", n: 0 },
          { lifetime: { freshFor: 600_000, usableFor: null }, schema: Product },
        )
        const version = yield* store.version(keyOf("a"))
        const state = {
          adeptus: { data: { href: "/p/a", key: keyOf("a"), value: { slug: "a", name: "Old a", n: 0 }, version } },
        }
        const { memory, router } = yield* client("/p/a", hydrateOf(payload), { store, state })
        yield* router.firstScreen
        yield* Effect.sleep("20 millis")
        expect(router.snapshot()).toMatchObject({ source: "network", screen: { data: { name: "Product a" } } })
        expect(calls.client).toEqual([])
        expect(memory.state() ?? {}).not.toHaveProperty(["adeptus", "data"])
      }),
    ),
  )

  it.live("a write made while the answer was being decoded is newer: it stays, and is drawn", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        const store = yield* Caches.make
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        holdDecode = Option.some({ entered, release })
        const making = yield* Effect.forkChild(client("/p/a", hydrateOf(payload), { store }))
        yield* Deferred.await(entered)
        holdDecode = Option.none()
        yield* store.set(Store.key(keyOf("a"), Product), { slug: "a", name: "Written meanwhile", n: 9 })
        yield* Deferred.succeed(release, undefined)
        const { router } = yield* Fiber.join(making)
        yield* router.firstScreen
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: { name: "Written meanwhile" } })
        expect(Option.getOrNull(store.peek(keyOf("a")))?.data).toMatchObject({ name: "Written meanwhile" })
      }),
    ),
  )
})

describe("a cacheable entry the server shipped", () => {
  it.live("a write made while it was being decoded is newer: it stays, and is drawn", () =>
    run(
      Effect.gen(function* () {
        cacheControl = "private, max-age=60"
        const { payload } = yield* render("/p/a", handleCached)
        expect(payload.entries.map((entry) => entry.key)).toContain(keyOf("a"))
        const store = yield* Caches.make
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        holdDecode = Option.some({ entered, release })
        const making = yield* Effect.forkChild(client("/p/a", hydrateOf(payload), { store }))
        yield* Deferred.await(entered)
        holdDecode = Option.none()
        yield* store.set(Store.key(keyOf("a"), Product), { slug: "a", name: "Written meanwhile", n: 9 })
        yield* Deferred.succeed(release, undefined)
        const { router } = yield* Fiber.join(making)
        yield* router.firstScreen
        expect(Option.getOrNull(store.peek(keyOf("a")))?.data).toMatchObject({ name: "Written meanwhile" })
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: { name: "Written meanwhile" } })
      }),
    ),
  )
})

describe("a navigation heard while the first screen is still being had", () => {
  it.live("B, clicked while A's answer was decoded, is the screen: A never takes it after", () =>
    run(
      Effect.gen(function* () {
        const { payload } = yield* render("/p/a")
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        holdDecode = Option.some({ entered, release })
        side = "client"
        const memory = yield* Navigation.makeMemory("https://app.test/p/a")
        const store = yield* Caches.make
        const making = yield* Effect.forkChild(
          Router.make({ routes: app.tree, hydrate: hydrateOf(payload) }).pipe(
            Effect.provideService(Navigation.Navigation, memory.backend),
            Store.provide(store),
          ),
        )
        yield* Deferred.await(entered)
        holdDecode = Option.none()
        // The router listens already: the click is its own navigation, newer than A.
        const toB = yield* memory.backend.navigate(
          "/p/b",
          Navigation.navigateOptions("auto", Navigation.RouterInfo.make({})),
        )
        const committedB = yield* Effect.forkChild(toB.committed)
        yield* Fiber.join(committedB)
        yield* Deferred.succeed(release, undefined)
        const router = yield* Fiber.join(making)
        yield* Effect.sleep("30 millis")
        expect(memory.entries().at(-1)).toBe("/p/b")
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", href: "/p/b", data: { slug: "b" } })
        expect(calls.client).toEqual(["b"])
      }),
    ),
  )
})
