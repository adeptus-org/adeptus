// A server may keep, between requests, the documents whose headers let anyone keep
// them, and serve one stale while it is drawn again behind it (`keepDocuments`).
import { Effect, Schema } from "effect"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { FormAction, Route } from "../../src"
import { createServerEntry, KeptDocuments, ServerActions } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"

const shell = "<html><body><!--router-view--><!--router-tail--></body></html>"

const site = () => {
  let draws = 0
  const route = Route.define({
    id: "news",
    ssr: true,
    load: { success: Schema.Number, run: () => Effect.sync(() => ++draws) },
  })
  const app = WebRouter.define({
    router: routerOf([{ path: "/news", route }]),
    pages: { news: { views: { ready: Page.template(route, (page, { el }) => el("h1", {}, "Edition " + page.data)) } } },
  })
  return { app, draws: () => draws }
}

const shared = { "cache-control": "public, s-maxage=10, stale-while-revalidate=60" }
const get = (path: string) => new Request("https://app.test" + path)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(0)
})
afterEach(() => vi.useRealTimers())

it("serves a public document from memory while fresh, stale behind a new drawing, and anew once revalidated", async () => {
  const { app, draws } = site()
  const entry = createServerEntry(app, { headers: () => shared, keepDocuments: { entries: 10 } })
  try {
    expect(await (await entry.render(get("/news"), shell)).text()).toContain("Edition 1")
    vi.setSystemTime(4_000)
    const fresh = await entry.render(get("/news"), shell)
    expect(await fresh.text()).toContain("Edition 1")
    expect(fresh.headers.get("age")).toBe("4")
    expect(fresh.headers.get("cache-control")).toBe(shared["cache-control"])
    expect(draws()).toBe(1)

    // Past s-maxage, within stale-while-revalidate: the kept one now, a new one behind it.
    vi.setSystemTime(20_000)
    expect(await (await entry.render(get("/news"), shell)).text()).toContain("Edition 1")
    await expect.poll(draws).toBe(2)
    await expect.poll(async () => (await entry.render(get("/news"), shell)).text()).toContain("Edition 2")

    // Another query is another document.
    expect(await (await entry.render(get("/news?page=2"), shell)).text()).toContain("Edition 3")

    await entry.revalidate(["/news"])
    expect(await (await entry.render(get("/news"), shell)).text()).toContain("Edition 4")
    expect(await (await entry.render(get("/news?page=2"), shell)).text()).toContain("Edition 5")
    expect(draws()).toBe(5)
  } finally {
    await entry.dispose()
  }
})

it("draws anew a document past its stale window, one nobody may keep, and every one without keepDocuments", async () => {
  const kept = site()
  const entry = createServerEntry(kept.app, { headers: () => shared, keepDocuments: { entries: 10 } })
  await entry.render(get("/news"), shell)
  vi.setSystemTime(100_000)
  expect(await (await entry.render(get("/news"), shell)).text()).toContain("Edition 2")
  await entry.dispose()

  const personal = site()
  const privately = createServerEntry(personal.app, { keepDocuments: { entries: 10 } })
  await privately.render(get("/news"), shell)
  expect(await (await privately.render(get("/news"), shell)).text()).toContain("Edition 2")
  await privately.dispose()

  const plain = site()
  const never = createServerEntry(plain.app, { headers: () => shared })
  await never.render(get("/news"), shell)
  expect(await (await never.render(get("/news"), shell)).text()).toContain("Edition 2")
  await never.dispose()
})

it("forgets a kept document from an action that changed it", async () => {
  let draws = 0
  const publish = FormAction.define({ input: Schema.Struct({}), success: Schema.Void, error: Schema.Never })
  const route = Route.define({
    id: "news",
    ssr: true,
    load: { success: Schema.Number, run: () => Effect.sync(() => ++draws) },
    actions: ({ action }) => ({ publish: action({ ...publish }) }),
  })
  const app = WebRouter.define({
    router: routerOf([{ path: "/news", route }]),
    pages: { news: { views: { ready: Page.template(route, (page, { el }) => el("h1", {}, "Edition " + page.data)) } } },
  })
  const actions = [
    ServerActions.bind(route, "publish", publish, () =>
      Effect.flatMap(Effect.service(KeptDocuments), (kept) => kept.revalidate(["/news"])),
    ),
  ]
  const entry = createServerEntry(app, { headers: () => shared, keepDocuments: { entries: 10 }, actions })
  await entry.render(get("/news"), shell)
  expect(await (await entry.render(get("/news"), shell)).text()).toContain("Edition 1")
  const origin = "https://app.test"
  const posted = await entry.handleRequest(
    new Request(origin + "/news", {
      method: "POST",
      headers: { origin, accept: "application/vnd.adeptus.action+json" },
      body: new URLSearchParams({ intent: "publish" }),
    }),
  )
  expect((await posted?.json())._tag).toBe("Success")
  expect(await (await entry.render(get("/news"), shell)).text()).toContain("Edition 2")
  await entry.dispose()
})

it("keeps at most `entries` documents, forgetting the one kept longest", async () => {
  const { app, draws } = site()
  const entry = createServerEntry(app, { headers: () => shared, keepDocuments: { entries: 2 } })
  for (const page of ["1", "2", "3"]) {
    vi.setSystemTime(Number(page))
    await entry.render(get("/news?page=" + page), shell)
  }
  await entry.render(get("/news?page=3"), shell)
  await entry.render(get("/news?page=2"), shell)
  expect(draws()).toBe(3)
  await entry.render(get("/news?page=1"), shell)
  expect(draws()).toBe(4)
  await entry.dispose()
})
