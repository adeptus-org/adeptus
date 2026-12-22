// @vitest-environment happy-dom
// A screen's data that could not be loaded again behind it stays drawn, and
// `RouterStatus.refresh` says so until it is asked for again or leaves the screen.
import { Deferred, Duration, Effect, Layer, Schema, Stream, SubscriptionRef } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import * as Navigation from "../../src/navigation"
import { Page, RouterStatus, WebRouter, type RefreshStatus } from "../../src/web"
import { eventually } from "../support/eventually"
import { headless } from "../support/headless"
import { routerIn, routerOf } from "../support/router"

type Answer = Effect.Effect<string, string>

let apps = 0

interface Options {
  readonly cache?: typeof Cache.memory
  /** The query the first page reads. */
  readonly home?: "thread" | "shell"
  readonly staleTime?: Duration.Input
  /** Whether the layout asks again on its own for what failed. */
  readonly recovers?: boolean
}

/** An app whose layout and pages each read a query, answered by what `answers` holds now. */
const mounted = Effect.fnUntraced(function* ({
  cache = Cache.memory,
  home = "thread",
  staleTime = "1 hour",
  recovers = false,
}: Options = {}) {
  const root = document.createElement("div")
  document.body.replaceChildren(root)
  const app = apps++
  const answers: Record<"shell" | "thread" | "other", Answer> = {
    shell: Effect.succeed("shell 1"),
    thread: Effect.succeed("thread 1"),
    other: Effect.succeed("other 1"),
  }
  const query = (name: keyof typeof answers) =>
    Query.define(`refresh-status/${app}/${name}`, {
      success: Schema.String,
      error: Schema.String,
      staleTime,
      fetch: () => Effect.suspend(() => answers[name]),
    })
  const queries = { shell: query("shell"), thread: query("thread"), other: query("other") }
  const shell = Route.define({ id: "shell", query: () => Route.query(queries.shell, {}) })
  const thread = Route.define({ id: "thread", query: () => Route.query(queries[home], {}) })
  const other = Route.define({ id: "other", query: () => Route.query(queries.other, {}) })

  const seen: Array<string> = []
  const refs: Array<SubscriptionRef.SubscriptionRef<RefreshStatus>> = []
  let pageDraws = 0
  const Banner = Page.component(
    { uses: { status: RouterStatus }, follows: ({ status }) => ({ refresh: status.refresh }) },
    (_props: {}, { status }, ui, { refresh }) => {
      refs.push(status.refresh)
      const text = refresh._tag === "Failed" ? refresh.failures.map(({ error }) => error.message).join(", ") : "Idle"
      if (seen.at(-1) !== text) seen.push(text)
      return ui.el("p", { role: "status" }, text)
    },
  )
  /** Recovers as an app may: asks again a while after a refresh failed, for as long as it fails. */
  const recover = Page.ref<HTMLElement>()(() =>
    Effect.flatMap(RouterStatus, ({ refresh }) =>
      SubscriptionRef.changes(refresh).pipe(
        Stream.debounce("20 millis"),
        Stream.filter(({ _tag }) => recovers && _tag === "Failed"),
        Stream.runForEach(() => Effect.andThen(queries.shell.invalidateAll, queries.thread.invalidateAll)),
      ),
    ),
  )
  const web = WebRouter.define({
    router: routerOf([{ path: "/", layout: shell, index: thread, children: [{ path: "other", route: other }] }]),
    pages: {
      shell: {
        views: {
          ready: Page.template(shell, (page, ui) =>
            ui.el(
              "div",
              { ref: recover() },
              Banner(ui, {}),
              ui.el("h1", {}, page.data),
              ui.el("main", { "data-router-outlet": "" }),
            ),
          ),
        },
      },
      thread: {
        views: {
          ready: Page.template(thread, (page, ui) => {
            pageDraws++
            return ui.el("article", {}, page.data)
          }),
        },
      },
      other: { views: { ready: Page.template(other, (page, ui) => ui.el("article", {}, page.data)) } },
    },
  })
  const platform = Layer.mergeAll(
    WebRouter.platform({ cache, navigation: Navigation.layerMemory("https://app.test/") }),
    headless,
  )
  const context = yield* Layer.build(WebRouter.layer(web, { root }).pipe(Layer.provide(platform)))
  const router = routerIn(context, web.router)
  yield* router.firstScreen
  yield* eventually(() => root.querySelector("article")?.textContent === `${home} 1`)
  return {
    answers,
    queries,
    router,
    seen,
    services: Store.provide(router.store),
    status: () => SubscriptionRef.getUnsafe(refs[0]!),
    banner: () => root.querySelector("[role=status]")?.textContent,
    title: () => root.querySelector("h1")?.textContent,
    article: () => root.querySelector("article")?.textContent,
    pageDraws: () => pageDraws,
  }
})

it.live.each([
  { name: "memory", cache: Cache.memory },
  { name: "none", cache: Cache.none },
])("$name: a failed refresh is said with its query and error, and the screen stays", ({ cache }) =>
  Effect.gen(function* () {
    const app = yield* mounted({ cache })
    expect(app.status()).toEqual({ _tag: "Idle" })
    const draws = app.pageDraws()

    app.answers.thread = Effect.fail("offline")
    yield* app.queries.thread.invalidateAll.pipe(app.services)
    yield* eventually(() => app.banner() === "offline")
    expect(app.status()).toMatchObject({
      _tag: "Failed",
      failures: [
        { key: app.queries.thread.keyOf({}), error: { _tag: "LoadFailed", routeId: "thread", error: "offline" } },
      ],
    })
    expect(app.router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "thread 1" })
    expect(app.article()).toBe("thread 1")
    // The page shows what it showed: only what follows the status is drawn again.
    expect(app.pageDraws()).toBe(draws)
  }),
)

it.live("invalidating again recovers, and each failed attempt is said anew", () =>
  Effect.gen(function* () {
    const app = yield* mounted()
    app.answers.thread = Effect.fail("offline")
    yield* app.queries.thread.invalidateAll.pipe(app.services)
    yield* eventually(() => app.banner() === "offline")

    const gate = yield* Deferred.make<string, string>()
    app.answers.thread = Deferred.await(gate)
    yield* app.queries.thread.invalidateAll.pipe(app.services)
    yield* eventually(() => app.banner() === "Idle")
    expect(app.article()).toBe("thread 1")
    yield* Deferred.fail(gate, "offline")
    yield* eventually(() => app.banner() === "offline")

    app.answers.thread = Effect.succeed("thread 2")
    yield* app.queries.thread.invalidateAll.pipe(app.services)
    yield* eventually(() => app.article() === "thread 2")
    expect(app.status()).toEqual({ _tag: "Idle" })
    expect(app.seen).toEqual(["Idle", "offline", "Idle", "offline", "Idle"])
  }),
)

it.live("one notification is enough: the app follows the status and asks again until it loads", () =>
  Effect.gen(function* () {
    const app = yield* mounted({ recovers: true })
    let attempts = 0
    app.answers.thread = Effect.suspend(() => (++attempts < 3 ? Effect.fail("offline") : Effect.succeed("deleted")))
    yield* app.queries.thread.invalidateAll.pipe(app.services)
    yield* eventually(() => app.article() === "deleted")
    expect(app.status()).toEqual({ _tag: "Idle" })
    // It stops once it loaded.
    yield* Effect.sleep("60 millis")
    expect(attempts).toBe(3)
  }),
)

it.live("a layout and a page that fail are both said, and each recovers on its own", () =>
  Effect.gen(function* () {
    const app = yield* mounted()
    app.answers.shell = Effect.fail("shell offline")
    app.answers.thread = Effect.die(new Error("thread broke"))
    yield* app.queries.shell.invalidate({}).pipe(app.services)
    yield* app.queries.thread.invalidate({}).pipe(app.services)
    yield* eventually(() => app.status()._tag === "Failed" && app.banner()!.includes(", "))
    expect(app.status()).toMatchObject({
      failures: [
        { key: app.queries.shell.keyOf({}), error: { _tag: "LoadFailed" } },
        { key: app.queries.thread.keyOf({}), error: { _tag: "LoadDefect" } },
      ],
    })

    app.answers.shell = Effect.succeed("shell 2")
    yield* app.queries.shell.invalidate({}).pipe(app.services)
    yield* eventually(() => app.title() === "shell 2")
    expect(app.status()).toMatchObject({ failures: [{ key: app.queries.thread.keyOf({}) }] })
  }),
)

it.live("a query that a layout and its page both read is said once", () =>
  Effect.gen(function* () {
    const app = yield* mounted({ home: "shell" })
    app.answers.shell = Effect.fail("offline")
    yield* app.queries.shell.invalidate({}).pipe(app.services)
    yield* eventually(() => app.banner() !== "Idle")
    expect(app.banner()).toBe("offline")
    app.answers.shell = Effect.succeed("shell 2")
    yield* app.queries.shell.invalidate({}).pipe(app.services)
    yield* eventually(() => app.article() === "shell 2")
    expect(app.status()).toEqual({ _tag: "Idle" })
  }),
)

it.live.each([{ staleTime: "1 hour" }, { staleTime: 0 }] as const)(
  "stale after $staleTime: a read of the app's own clears the failure, though its value is the same",
  ({ staleTime }) =>
    Effect.gen(function* () {
      const app = yield* mounted({ staleTime })
      app.answers.thread = Effect.fail("offline")
      yield* app.queries.thread.invalidateAll.pipe(app.services)
      yield* eventually(() => app.banner() === "offline")

      app.answers.thread = Effect.succeed("thread 1")
      expect(yield* app.queries.thread.get({}).pipe(app.services)).toBe("thread 1")
      yield* eventually(() => app.banner() === "Idle")
      expect(app.status()).toEqual({ _tag: "Idle" })
    }),
)

it.live("a failure leaves with its screen, and the next one says nothing of it", () =>
  Effect.gen(function* () {
    const app = yield* mounted()
    app.answers.thread = Effect.fail("offline")
    yield* app.queries.thread.invalidateAll.pipe(app.services)
    yield* eventually(() => app.banner() === "offline")
    yield* app.router.navigate("/other")
    yield* eventually(() => app.article() === "other 1")
    expect(app.status()).toEqual({ _tag: "Idle" })
  }),
)

it.live("a refresh that another replaces says nothing of its own", () =>
  Effect.gen(function* () {
    const app = yield* mounted()
    const stopped = yield* Deferred.make<void>()
    const started = yield* Deferred.make<void>()
    app.answers.thread = Deferred.succeed(started, undefined).pipe(
      Effect.andThen(Effect.never),
      Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
    )
    yield* app.queries.thread.invalidateAll.pipe(app.services)
    yield* Deferred.await(started)
    app.answers.thread = Effect.succeed("thread 2")
    yield* app.queries.thread.invalidateAll.pipe(app.services)
    yield* Deferred.await(stopped)
    yield* eventually(() => app.article() === "thread 2")
    expect(app.seen).toEqual(["Idle"])
  }),
)

it.live("stale data checked behind a navigation says when it could not be loaded", () =>
  Effect.gen(function* () {
    const app = yield* mounted({ staleTime: 0 })
    yield* app.router.navigate("/other")
    yield* eventually(() => app.article() === "other 1")
    app.answers.thread = Effect.fail("offline")
    yield* app.router.navigate("/")
    yield* eventually(() => app.banner() === "offline")
    expect(app.article()).toBe("thread 1")
    expect(app.status()).toMatchObject({ failures: [{ key: app.queries.thread.keyOf({}) }] })
  }),
)

it.effect("the status of a server's document is idle", () =>
  Effect.gen(function* () {
    const status = yield* RouterStatus
    expect(yield* SubscriptionRef.get(status.refresh)).toEqual({ _tag: "Idle" })
  }).pipe(Effect.provide(RouterStatus.none)),
)
