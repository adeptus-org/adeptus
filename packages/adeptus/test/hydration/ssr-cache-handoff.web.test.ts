// @vitest-environment happy-dom
import { Effect, Match, Schema } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import * as Cache from "../../src/cache"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { Page, WebRouter, start } from "../../src/web"
import { payloadText } from "../support/html"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

const href = "https://app.test/"
const shell = DocumentShell.layer(
  '<html><body><main id="host"><!--router-view--></main><!--router-tail--></body></html>',
)
const t0 = 1_800_000_000_000
const reusable = "public, max-age=60"

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe.each([
  ["none", Cache.none],
  ["memory", Cache.memory],
] as const)("SSR with Cache.%s", (_, cache) => {
  const render = async (policy: string, upstreamAge: number) => {
    vi.useFakeTimers({ toFake: ["Date"], now: t0 })
    let reads = 0
    const stock = Query.define("handoff/stock", {
      success: Schema.Number,
      whenStale: "wait",
      fetch: (_, { respond }) =>
        Effect.sync(() => {
          respond(new Headers({ "cache-control": "max-age=8, must-revalidate", age: String(upstreamAge) }))
          return ++reads
        }),
    })
    const page = Route.define({ id: "stock", query: () => Route.query(stock, {}) })
    const away = Route.define({ id: "away" })
    const app = WebRouter.define({
      router: routerOf([
        { path: "/", route: page },
        { path: "/away", route: away },
      ]),
      pages: {
        stock: { views: { ready: Page.template(page, (p, ui) => ui.el("p", {}, String(p.data))) } },
        away: { views: { ready: Page.template(away, (_, ui) => ui.el("p", {}, "away")) } },
      },
    })
    const headers = vi.fn(() => ({ "cache-control": policy }))
    const handle = served(ServerRouter.handler(app, { cache, headers }), shell)
    const response = await Effect.runPromise(Effect.provide(handle(new Request(href)), headless))
    expect(response.headers.get("cache-control")).toBe(policy)
    expect(headers).toHaveBeenCalledOnce()
    const html = await response.text()
    expect(reads).toBe(1)
    return {
      payload: Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(payloadText(html)),
      reads: () => reads,
      mount: (age: number, client: typeof Cache.memory | typeof Cache.none) => {
        // Serve the exact same document after time in an intermediary, without sleeping.
        vi.setSystemTime(t0 + age)
        document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML
        return start(app, { root: "#host", hydrate: true, cache: client, navigation: Navigation.layerMemory(href) })
      },
    }
  }

  it("ships a cacheable route as a reusable entry", async () => {
    const { payload } = await render(reusable, 0)
    expect(payload.initialData).toBeUndefined()
    expect(payload.entries).toMatchObject([{ query: "handoff/stock", lifetime: { freshFor: 8000, usableFor: 8000 } }])
  })

  it.each([
    { age: 0, readsOnReturn: 1 },
    { age: 7000, readsOnReturn: 2 },
  ])(
    "uses only the remaining lifetime on a return navigation (document age $age ms)",
    async ({ age, readsOnReturn }) => {
      const { mount, reads } = await render(reusable, 0)
      const router = await mount(age, Cache.memory)
      try {
        expect(reads()).toBe(1)
        await router.navigate("/away")
        vi.setSystemTime(t0 + age + 2000)
        await router.navigate("/")
        expect(reads()).toBe(readsOnReturn)
        await expect.poll(() => document.querySelector("#host p")?.textContent).toBe(String(readsOnReturn))
      } finally {
        await router.dispose()
      }
    },
  )

  it("lets a client with Cache.none use the response once", async () => {
    const { mount, reads } = await render(reusable, 0)
    const router = await mount(0, Cache.none)
    try {
      expect(reads()).toBe(1)
      await router.navigate("/away")
      await router.navigate("/")
      expect(reads()).toBe(2)
    } finally {
      await router.dispose()
    }
  })

  it("uses the browser clock alone for a private no-store document despite clock skew", async () => {
    const { mount, reads } = await render("private, no-store", 0)
    const router = await mount(86_400_000, Cache.memory)
    try {
      await router.navigate("/away")
      await router.navigate("/")
      expect(reads()).toBe(1)
    } finally {
      await router.dispose()
    }
  })

  it.each([
    { upstreamAge: 0, documentAge: 9000 },
    { upstreamAge: 5, documentAge: 3000 },
  ])(
    "revalidates on arrival after $upstreamAge s upstream and $documentAge ms in HTML",
    async ({ upstreamAge, documentAge }) => {
      const { mount, reads } = await render(reusable, upstreamAge)
      const router = await mount(documentAge, Cache.memory)
      try {
        expect(reads()).toBe(2)
        await expect.poll(() => document.querySelector("#host p")?.textContent).toBe("2")
      } finally {
        await router.dispose()
      }
    },
  )
})

it.each([
  { mode: "none", cache: Cache.none, change: "write" },
  { mode: "none", cache: Cache.none, change: "expire" },
  { mode: "memory", cache: Cache.memory, change: "write" },
  { mode: "memory", cache: Cache.memory, change: "expire" },
] as const)("keeps hidden inputs private and observes $change while away (SSR $mode)", async ({ cache, change }) => {
  const secret = { id: "server-only-argument" }
  const source = Query.define("handoff/input:price", {
    args: { id: Schema.String },
    success: Schema.Number,
    staleTime: "1 hour",
    fetch: () => Effect.succeed(3),
  })
  let reads = 0
  const total = Query.define("handoff/total", {
    success: Schema.Number,
    staleTime: "1 hour",
    fetch: () =>
      Effect.gen(function* () {
        reads++
        return yield* Effect.orDie(source.get(secret))
      }),
  })
  const page = Route.define({ id: "total", query: () => Route.query(total, {}) })
  const away = Route.define({ id: "away" })
  const app = WebRouter.define({
    router: routerOf([
      { path: "/", route: page },
      { path: "/away", route: away },
    ]),
    pages: {
      total: { views: { ready: Page.template(page, (p, ui) => ui.el("p", {}, String(p.data))) } },
      away: { views: { ready: Page.template(away, (_, ui) => ui.el("p", {}, "away")) } },
    },
  })
  const handle = served(ServerRouter.handler(app, { cache }), shell)
  const response = await Effect.runPromise(Effect.provide(handle(new Request(href)), headless))
  const html = await response.text()
  expect(html).not.toContain(secret.id)
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML
  const mounted = await start(app, { root: "#host", hydrate: true, navigation: Navigation.layerMemory(href) })
  try {
    const store = mounted.router.store
    const key = await Effect.runPromise(source.keyOfEffect(secret))
    await mounted.navigate("/away")
    await mounted.navigate("/")
    expect(reads).toBe(1)
    await mounted.navigate("/away")
    await Effect.runPromise(
      Match.value(change).pipe(
        Match.when("write", () =>
          Effect.asVoid(store.adopt(key, 5, { lifetime: { freshFor: 60_000, usableFor: null } })),
        ),
        Match.when("expire", () => Effect.asVoid(store.expire([key]))),
        Match.exhaustive,
      ),
    )
    await mounted.navigate("/")
    expect(reads).toBe(2)
  } finally {
    await mounted.dispose()
  }
})
