// @vitest-environment happy-dom
// A document whose answer has expired as the browser starts: the server's page stays on
// screen, with no view mounted, until the read ends, and the view starts from its answer.
import { Deferred, Effect, Schema, SubscriptionRef } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { Query, Route, Session } from "../../src"
import * as Navigation from "../../src/navigation"
import * as Cache from "../../src/cache"
import { ServerRouter } from "../../src/server"
import { App, Page, start } from "../../src/web"
import { headless } from "../support/headless"
import { DocumentShell, served } from "../support/served"

const origin = "https://app.test"
const shell = DocumentShell.layer(
  '<html><head></head><body><main id="host"><!--router-view--></main><!--router-tail--></body></html>',
)
const t0 = 1_800_000_000_000

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.head.replaceChildren()
  document.body.replaceChildren()
})

interface Timing {
  readonly staleTime?: "1 second" | 0
  readonly whenStale?: "wait"
  readonly cacheControl?: string
}
const waits: Timing = { staleTime: "1 second", whenStale: "wait" }

/** The page of `/` as the server wrote it with answer 1, `age` ms old as the browser
 * starts. Every later read waits for `answer`. */
const open = async ({ cacheControl, ...timing }: Timing, age: number) => {
  vi.useFakeTimers({ toFake: ["Date"], now: t0 })
  let reads = 0
  const mounted: Array<string> = []
  const answer = Deferred.makeUnsafe<void, string>()
  const detailAnswer = Deferred.makeUnsafe<void>()
  const user = Effect.runSync(SubscriptionRef.make(""))
  const thread = Query.define("expired/thread", {
    success: Schema.Number,
    error: Schema.String,
    ...timing,
    fetch: (_, { respond }) =>
      Effect.gen(function* () {
        const read = ++reads
        if (cacheControl !== undefined) respond(new Headers({ "cache-control": cacheControl }))
        if (read > 1) yield* Deferred.await(answer)
        return read
      }),
  })
  const detail = Query.define("expired/detail", {
    args: { id: Schema.Number },
    success: Schema.String,
    staleTime: "1 hour",
    // Slow enough on the server to come in the stream, after the page.
    fetch: ({ id }) => Effect.as(id === 1 ? Effect.sleep("20 millis") : Deferred.await(detailAnswer), "detail " + id),
  })
  const opened = Page.ref<HTMLElement, string>()((_, last) => Effect.sync(() => void mounted.push(last)))
  const Messages = Page.component(
    { state: ({ last }: { readonly last: string }) => ({ cursor: last }) },
    ({ last }, _, ui) => ui.el("p", { id: "last", ref: opened(last) }, last + " from " + ui.state.value.cursor),
  )
  const page = Page.define({
    path: "/",
    query: () => Route.query(thread, {}),
    resources: ({ data }) => ({ detail: Route.query(detail, { id: data }) }),
    screens: { loading: (_, ui) => ui.el("p", { id: "loading" }, "Loading") },
    head: () => ({ title: "Thread", meta: [{ name: "description", content: "A thread" }] }),
    view: (page, ui) =>
      ui.el(
        "section",
        {},
        Messages(ui, { last: String(page.data) }),
        ui.el("input", { name: "draft" }),
        ui.stream(page.resources.detail, {
          loading: () => ui.el("i", {}, "loading detail"),
          ready: (text) => ui.el("i", {}, text),
          error: () => ui.el("i", {}, "failed"),
        }),
      ),
  })
  const away = Page.define({ path: "/away", view: (_, ui) => ui.el("h1", {}, "Away") })
  const app = App.define({ pages: [page, away] })

  const handle = served(ServerRouter.handler(app, { cache: Cache.memory }), shell)
  const response = await Effect.runPromise(Effect.provide(handle(new Request(origin + "/")), headless))
  const html = new DOMParser().parseFromString(await response.text(), "text/html")
  expect(html.querySelectorAll("template[data-router-patch]")).toHaveLength(1)
  // The region's late HTML, put in its place as the document's own script does.
  for (const patch of html.querySelectorAll<HTMLTemplateElement>("template[data-router-patch]")) {
    const region = html.querySelector<HTMLElement>(`[data-router-region="${patch.dataset.routerPatch}"]`)
    region?.replaceChildren(patch.content)
    region?.setAttribute("data-router-state", patch.dataset.routerState ?? "")
  }
  document.head.innerHTML = html.head.innerHTML
  document.body.innerHTML = html.body.innerHTML
  const host = document.getElementById("host")!
  const root = host.firstElementChild!
  host.querySelector("input")!.value = "typed early"
  expect(host.querySelector("i")?.textContent).toBe("detail 1")

  // The page's own clock says how long ago the document came.
  const responseStart = performance.now() - age
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([
    Object.assign(Object.create(null) as PerformanceEntry, { responseStart }),
  ])
  const router = await start(app, {
    root: "#host",
    hydrate: true,
    cache: Cache.memory,
    navigation: Navigation.layerMemory(origin + "/"),
    session: Session.fromRef(user),
  })
  await expect.poll(() => reads).toBe(2)
  const text = (selector: string) => host.querySelector(selector)?.textContent
  /** The server's page as it was, with nothing of the app's code running in it. */
  const untouched = () => {
    expect(host.firstElementChild).toBe(root)
    expect(text("#last")).toBe("1 from 1")
    expect(host.querySelector("#loading")).toBeNull()
    expect(document.title).toBe("Thread")
    expect(document.head.querySelectorAll("meta[name=description]")).toHaveLength(1)
    expect(mounted).toEqual([])
  }
  return {
    router,
    host,
    root,
    text,
    untouched,
    mounted,
    user,
    reads: () => reads,
    answer: () => Effect.runPromise(Deferred.succeed(answer, undefined)),
    fail: () => Effect.runPromise(Deferred.fail(answer, "down")),
    answerDetail: () => Effect.runPromise(Deferred.succeed(detailAnswer, undefined)),
  }
}

it.each<{ readonly name: string; readonly timing: Timing; readonly age: number }>([
  { name: "a query that waits, after its staleTime", timing: waits, age: 1500 },
  { name: "a query that waits, a day later", timing: waits, age: 86_400_000 },
  { name: "a query that waits and is never fresh, at once", timing: { staleTime: 0, whenStale: "wait" }, age: 0 },
  { name: "an HTTP answer past its max-age", timing: { cacheControl: "max-age=1" }, age: 1500 },
])("keeps the server's page until the new answer, and starts the view from it: $name", async ({ timing, age }) => {
  const page = await open(timing, age)
  try {
    page.untouched()
    await page.answer()
    await expect.poll(() => page.text("#last")).toBe("2 from 2")
    expect(page.host.firstElementChild).toBe(page.root)
    expect(page.host.querySelector("input")?.value).toBe("typed early")
    expect(document.head.querySelectorAll("meta[name=description]")).toHaveLength(1)
    expect(page.mounted).toEqual(["2"])
    expect(page.reads()).toBe(2)
  } finally {
    await page.router.dispose()
  }
})

it("shows the error screen when the read fails", async () => {
  const page = await open(waits, 1500)
  try {
    page.untouched()
    await page.fail()
    await expect.poll(() => page.text("[role=alert] h1")).toBe("This page could not be opened")
    expect(page.root.isConnected).toBe(false)
    expect(page.mounted).toEqual([])
  } finally {
    await page.router.dispose()
  }
})

it("takes the server's page away at once when the session changes during the read", async () => {
  const page = await open(waits, 1500)
  try {
    page.untouched()
    await Effect.runPromise(SubscriptionRef.set(page.user, "bob"))
    await expect.poll(() => page.text("#loading")).toBe("Loading")
    expect(page.root.isConnected).toBe(false)
    await page.answer()
    await expect.poll(() => page.text("#last")).toBe("3 from 3")
    expect(page.root.isConnected).toBe(false)
  } finally {
    await page.router.dispose()
  }
})

it("does not show the server's region beside data that binds it to another key", async () => {
  const page = await open(waits, 1500)
  try {
    page.untouched()
    await page.answer()
    await expect.poll(() => page.text("#last")).toBe("2 from 2")
    expect(page.text("i")).toBe("loading detail")
    await page.answerDetail()
    await expect.poll(() => page.text("i")).toBe("detail 2")
  } finally {
    await page.router.dispose()
  }
})

it("follows a fragment and a link during a read that does not end", async () => {
  const page = await open(waits, 1500)
  try {
    await page.router.navigate("/#last")
    page.untouched()
    await page.router.navigate("/away")
    expect(page.text("h1")).toBe("Away")
    expect(page.root.isConnected).toBe(false)
  } finally {
    await page.router.dispose()
  }
})
