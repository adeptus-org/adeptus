// @vitest-environment happy-dom
// A component that follows refs of its services is drawn again by itself when one
// changes: its own element and what is under it, nothing else of its page.
import { Context, Deferred, Effect, Exit, Layer, Option, Result, Schema, Scope, SubscriptionRef } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { describe as describeTemplate, type Child } from "../../src/renderer/template"
import { mountDescription } from "../../src/renderer/template/TemplateDom"
import { ServerRouter } from "../../src/server"
import { App, Page, WebRouter, start } from "../../src/web"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { DocumentShell, served } from "../support/served"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const platformAt = (href: string) =>
  WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory(href) })

// A draft shared by two components, in a layout and in its page -------------------

/** What the shopper changed over the saved list, or nothing. */
class Draft extends Context.Service<
  Draft,
  {
    readonly items: SubscriptionRef.SubscriptionRef<Option.Option<ReadonlyArray<string>>>
  }
>()("test/follows/Draft") {
  static readonly layer = Layer.effect(
    Draft,
    Effect.map(SubscriptionRef.make(Option.none<ReadonlyArray<string>>()), (items) => ({ items })),
  )
}

const board = () => {
  const server = { items: ["a", "b", "c"] as ReadonlyArray<string> }
  const drawn = { board: 0, editor: 0, summary: [] as Array<string>, editors: 0 }
  const Items = Query.define("test/follows/items", {
    success: Schema.Array(Schema.String),
    staleTime: "1 hour",
    fetch: () => Effect.sync(() => server.items),
  })
  const Summary = Page.component(
    { uses: { draft: Draft }, follows: ({ draft }) => ({ items: draft.items }) },
    (props: { readonly saved: ReadonlyArray<string> }, _services, ui, { items }) => {
      const shown = Option.getOrElse(items, () => props.saved).join(" ")
      drawn.summary.push(shown)
      return ui.el("p", { "data-summary": "" }, shown)
    },
  )
  const Editor = Page.component(
    { uses: { draft: Draft }, follows: ({ draft }) => ({ items: draft.items }) },
    (props: { readonly saved: ReadonlyArray<string> }, { draft }, ui, { items }) => {
      drawn.editors++
      const shown = Option.getOrElse(items, () => props.saved)
      return ui.el(
        "section",
        {},
        ui.el("ol", {}, ...shown.map((item) => ui.el("li", { key: item }, item))),
        ui.el(
          "button",
          {
            type: "button",
            "data-rotate": "",
            on: {
              click: () => SubscriptionRef.set(draft.items, Option.some([...shown.slice(1), ...shown.slice(0, 1)])),
            },
          },
          "Rotate",
        ),
        // The form sends what is shown: the draft, while there is one.
        ui.el(
          "form",
          { method: "post" },
          ui.el("input", { type: "hidden", name: "items", value: shown.join(",") }),
          ui.el("button", { name: "intent", value: "save" }, "Save"),
        ),
      )
    },
  )
  const layout = Route.define({ id: "board", query: () => Route.query(Items, {}), provides: Draft.layer })
  const editor = Route.define({
    id: "editor",
    query: () => Route.query(Items, {}),
    actions: ({ action }) => ({
      save: action({
        input: Schema.Struct({ items: Schema.String }),
        // Shown as saved at once, over the list both parts of the screen show.
        optimistic: ({ input }) => input.items.split(","),
        run: ({ input }) =>
          Effect.gen(function* () {
            server.items = input.items.split(",")
            // Saved: the action itself takes the draft away. No view watches for it.
            yield* SubscriptionRef.set((yield* Draft).items, Option.none())
          }),
        invalidates: () => [Items],
      }),
    }),
  })
  const site = WebRouter.define({
    router: routerOf([{ path: "/board", layout, children: [{ path: "editor", route: editor }] }]),
    pages: {
      board: {
        views: {
          ready: Page.template(layout, (page, ui) => {
            drawn.board++
            return ui.el("div", {}, Summary(ui, { saved: page.data }), ui.el("main", { "data-router-outlet": "" }))
          }),
        },
      },
      editor: {
        views: {
          ready: Page.template(editor, (page, ui) => {
            drawn.editor++
            return ui.el("article", {}, Editor(ui, { saved: page.data }))
          }),
        },
      },
    },
  })
  return { server, drawn, site, editor }
}

const itemsOf = (root: HTMLElement) => Array.from(root.querySelectorAll("li")).map((item) => item.textContent)
const summaryOf = (root: HTMLElement) => root.querySelector("[data-summary]")?.textContent

it.live("one edits a draft: both components are drawn again, and neither their page nor their layout is", () =>
  Effect.gen(function* () {
    const { drawn, site } = board()
    const root = document.createElement("main")
    const mounted = yield* built(
      Layer.provide(
        WebRouter.layer(site, { root }).pipe(Layer.provide(platformAt("https://app.test/board/editor"))),
        headless,
      ),
    )
    yield* Effect.promise(() => expect.poll(() => itemsOf(root)).toEqual(["a", "b", "c"]))
    expect(summaryOf(root)).toBe("a b c")
    const rows = Array.from(root.querySelectorAll("li"))
    const templates = { board: drawn.board, editor: drawn.editor }
    root.querySelector<HTMLButtonElement>("[data-rotate]")!.click()
    yield* Effect.promise(() => expect.poll(() => itemsOf(root)).toEqual(["b", "c", "a"]))
    yield* Effect.promise(() => expect.poll(() => summaryOf(root)).toBe("b c a"))
    // Only the two components were drawn again: their page's and their layout's templates were not.
    expect({ board: drawn.board, editor: drawn.editor }).toEqual(templates)
    // Each row is the element it was, moved: none was made anew.
    expect(Array.from(root.querySelectorAll("li"))).toEqual([rows[1], rows[2], rows[0]])
    // What the form would send follows the draft too.
    expect(root.querySelector<HTMLInputElement>("input[name=items]")!.value).toBe("b,c,a")
    yield* mounted.close
  }),
)

it.live("saved: the action sends the draft and takes it away, and nothing shows the list from before again", () =>
  Effect.gen(function* () {
    const { server, drawn, site, editor } = board()
    const root = document.createElement("main")
    const mounted = yield* built(
      Layer.provide(
        WebRouter.layer(site, { root }).pipe(Layer.provide(platformAt("https://app.test/board/editor"))),
        headless,
      ),
    )
    const router = yield* wholeRouter(site.router).pipe(Effect.provide(mounted.context))
    yield* Effect.promise(() => expect.poll(() => itemsOf(root)).toEqual(["a", "b", "c"]))
    root.querySelector<HTMLButtonElement>("[data-rotate]")!.click()
    yield* Effect.promise(() => expect.poll(() => summaryOf(root)).toBe("b c a"))
    const before = drawn.summary.length
    yield* router.act(editor, "save", "/board/editor", {
      items: root.querySelector<HTMLInputElement>("input[name=items]")!.value,
    })
    expect(server.items).toEqual(["b", "c", "a"])
    // The draft is gone, and the level's services say so.
    const screen = router.snapshot().screen
    if (screen._tag !== "Ready") throw new Error("expected a ready screen")
    const draft = Context.getUnsafe(Option.getOrThrow(router.servicesOf(screen)), Draft)
    expect(SubscriptionRef.getUnsafe(draft.items)).toEqual(Option.none())
    yield* Effect.promise(() => expect.poll(() => itemsOf(root)).toEqual(["b", "c", "a"]))
    yield* Effect.sleep("30 millis")
    expect(summaryOf(root)).toBe("b c a")
    // Through the save and the load behind it, the summary never went back to the old list.
    expect(drawn.summary.slice(before).every((shown) => shown === "b c a")).toBe(true)
    yield* mounted.close
  }),
)

// One inside another, and several changes at once ---------------------------------

class Counter extends Context.Service<
  Counter,
  {
    readonly count: SubscriptionRef.SubscriptionRef<number>
    readonly label: SubscriptionRef.SubscriptionRef<string>
  }
>()("test/follows/Counter") {
  static readonly layer = Layer.effect(
    Counter,
    Effect.gen(function* () {
      return { count: yield* SubscriptionRef.make(0), label: yield* SubscriptionRef.make("count") }
    }),
  )
}

it.live(
  "a component inside another, both following one ref: each is drawn once for a change, and once for two at once",
  () =>
    Effect.gen(function* () {
      const drawn = { outer: 0, inner: 0, page: 0 }
      const Inner = Page.component(
        { uses: { counter: Counter }, follows: ({ counter }) => ({ count: counter.count }) },
        (_props: {}, _services, ui, { count }) => {
          drawn.inner++
          return ui.el("b", { "data-inner": "" }, count)
        },
      )
      const Outer = Page.component(
        { uses: { counter: Counter }, follows: ({ counter }) => ({ count: counter.count, label: counter.label }) },
        (_props: {}, _services, ui, { count, label }) => {
          drawn.outer++
          return ui.el("p", { "data-outer": "" }, `${label} ${count}: `, Inner(ui, {}))
        },
      )
      const page = Route.define({ id: "page", load: () => Effect.void, provides: Counter.layer })
      const child = Route.define({ id: "child", load: () => Effect.succeed("child") })
      const site = WebRouter.define({
        router: routerOf([{ path: "/", layout: page, children: [{ path: "c", route: child }] }]),
        pages: {
          page: {
            views: {
              ready: Page.template(page, (_page, ui) => {
                drawn.page++
                return ui.el("div", {}, Outer(ui, {}), ui.el("main", { "data-router-outlet": "" }))
              }),
            },
          },
          child: { views: { ready: Page.template(child, (shown, ui) => ui.el("i", {}, shown.data)) } },
        },
      })
      const root = document.createElement("main")
      const mounted = yield* built(
        Layer.provide(WebRouter.layer(site, { root }).pipe(Layer.provide(platformAt("https://app.test/c"))), headless),
      )
      const router = yield* wholeRouter(site.router).pipe(Effect.provide(mounted.context))
      yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-outer]")?.textContent).toBe("count 0: 0"))
      const screen = router.snapshot().screen
      if (screen._tag !== "Ready") throw new Error("expected a ready screen")
      const counter = Context.getUnsafe(Option.getOrThrow(router.servicesOf(screen)), Counter)
      const start = { ...drawn }
      yield* SubscriptionRef.set(counter.count, 1)
      yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-outer]")?.textContent).toBe("count 1: 1"))
      yield* Effect.sleep("20 millis")
      // The outer one drew the inner one: neither was drawn twice, and the page not at all.
      expect(drawn).toEqual({ outer: start.outer + 1, inner: start.inner + 1, page: start.page })
      // Two refs at once: one drawing.
      yield* Effect.andThen(SubscriptionRef.set(counter.label, "total"), SubscriptionRef.set(counter.count, 2))
      yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-outer]")?.textContent).toBe("total 2: 2"))
      yield* Effect.sleep("20 millis")
      expect(drawn).toEqual({ outer: start.outer + 2, inner: start.inner + 2, page: start.page })
      yield* mounted.close
    }),
)

// In a region whose branch is kept -------------------------------------------------

it.live("in a region's kept branch, a component keeps what its refs hold now when its page is described again", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<string>()
    const fast = Query.define("test/follows/fast", { success: Schema.String, fetch: () => Effect.succeed("fast") })
    const slow = Query.define("test/follows/slow", { success: Schema.String, fetch: () => Deferred.await(gate) })
    const Count = Page.component(
      { uses: { counter: Counter }, follows: ({ counter }) => ({ count: counter.count }) },
      (_props: {}, _services, ui, { count }) => ui.el("b", { "data-count": "" }, count),
    )
    const layout = Route.define({ id: "layout", load: () => Effect.void, provides: Counter.layer })
    const page = Route.define({
      id: "page",
      load: () => Effect.succeed("page"),
      resources: () => ({ fast: Route.query(fast, {}), slow: Route.query(slow, {}) }),
    })
    const site = WebRouter.define({
      router: routerOf([{ path: "/", layout, children: [{ path: "p", route: page }] }]),
      pages: {
        layout: {
          views: { ready: Page.template(layout, (_page, ui) => ui.el("main", { "data-router-outlet": "" })) },
        },
        page: {
          views: {
            ready: Page.template(page, (shown, ui) =>
              ui.el(
                "article",
                {},
                // The component is in the branch of a resource that is ready from the start.
                ui.stream(shown.resources.fast, {
                  loading: () => "…",
                  ready: () => Count(ui, {}),
                  error: () => "failed",
                }),
                ui.stream(shown.resources.slow, {
                  loading: () => "waiting",
                  ready: (value) => ui.el("i", { "data-slow": "" }, value),
                  error: () => "failed",
                }),
              ),
            ),
          },
        },
      },
    })
    const root = document.createElement("main")
    const mounted = yield* built(
      Layer.provide(WebRouter.layer(site, { root }).pipe(Layer.provide(platformAt("https://app.test/p"))), headless),
    )
    const router = yield* wholeRouter(site.router).pipe(Effect.provide(mounted.context))
    yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-count]")?.textContent).toBe("0"))
    const screen = router.snapshot().screen
    if (screen._tag !== "Ready") throw new Error("expected a ready screen")
    const counter = Context.getUnsafe(Option.getOrThrow(router.servicesOf(screen)), Counter)
    yield* SubscriptionRef.set(counter.count, 5)
    yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-count]")?.textContent).toBe("5"))
    // The other resource arrives: the page is described again, and the first region's
    // branch, kept from when the count was 0, is not what is drawn.
    yield* Deferred.succeed(gate, "slow")
    yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-slow]")?.textContent).toBe("slow"))
    expect(root.querySelector("[data-count]")?.textContent).toBe("5")
    // And it still follows.
    yield* SubscriptionRef.set(counter.count, 6)
    yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-count]")?.textContent).toBe("6"))
    yield* mounted.close
  }),
)

// What it may not draw, and what a server writes ----------------------------------

it.effect("a component that follows refs draws no resource's region: said as an invalid template", () =>
  Effect.gen(function* () {
    const words = Query.define("test/follows/words", { success: Schema.String, fetch: () => Effect.succeed("words") })
    const route = Route.define({
      id: "regions",
      load: () => Effect.succeed("data"),
      resources: () => ({ words: Route.query(words, {}) }),
    })
    const count = yield* SubscriptionRef.make(0)
    const services = Context.make(Counter, { count, label: yield* SubscriptionRef.make("count") })
    const view = Page.template(route, (page, ui) => {
      const Wrong = Page.component(
        { uses: { counter: Counter }, follows: ({ counter }) => ({ count: counter.count }) },
        (_props: {}, _services, inner, { count: now }) =>
          inner.el(
            "div",
            {},
            now,
            inner.stream(page.resources.words, { loading: () => "…", ready: (value) => value, error: () => "failed" }),
          ),
      )
      return ui.el("section", {}, Wrong(ui, {}))
    })
    const url = new URL("https://app.test/regions")
    const root = view.describe({
      url,
      href: () => "/regions",
      services,
      params: {},
      search: {},
      data: "data",
      routeId: route.id,
      dataKey: route.cacheKey({ params: {}, url }),
      resources: { words: { _tag: "Loading" } },
      under: { routeId: route.id, href: "/regions", params: {} },
    })
    const described = describeTemplate(root, { render: Option.none(), prefix: "", cache: Option.none() })
    expect(Result.isFailure(described) && described.failure.reason).toBe("RegionInComponent")
  }),
)

it.live(
  "a page can project ui.stream into a component that follows refs without losing the region on ref updates",
  () =>
    Effect.gen(function* () {
      const words = Query.define("test/follows/projected-words", {
        success: Schema.String,
        fetch: () => Effect.succeed("streamed words"),
      })
      const route = Route.define({
        id: "projected-regions",
        load: () => Effect.succeed("data"),
        resources: () => ({ words: Route.query(words, {}) }),
      })
      const count = yield* SubscriptionRef.make(0)
      const label = yield* SubscriptionRef.make("tab-a")
      const services = Context.make(Counter, { count, label })

      const Panel = Page.component(
        { uses: { counter: Counter }, follows: ({ counter }) => ({ label: counter.label }) },
        (props: { readonly children: Child<never, never> }, _services, ui, { label: active }) =>
          ui.el("div", { role: "tabpanel", "data-active": active, hidden: active !== "tab-b" }, props.children),
      )

      const view = Page.template(route, (page, ui) =>
        ui.el(
          "section",
          {},
          Panel(ui, {
            children: ui.stream(page.resources.words, {
              loading: () => ui.el("span", { class: "skel" }, "loading…"),
              ready: (value) => ui.el("strong", { class: "done" }, value),
              error: () => ui.el("em", {}, "failed"),
            }),
          }),
        ),
      )

      const url = new URL("https://app.test/projected")
      const makeProps = (state: { readonly _tag: "Loading" } | { readonly _tag: "Ready"; readonly value: string }) => ({
        url,
        href: () => "/projected",
        services,
        params: {},
        search: {},
        data: "data",
        routeId: route.id,
        dataKey: route.cacheKey({ params: {}, url }),
        resources: { words: state },
        under: { routeId: route.id, href: "/projected", params: {} },
      })

      // 1. Initial describe succeeds and registers the projected region
      const initialTree = view.describe(makeProps({ _tag: "Loading" }))
      const initialDescribed = Result.getOrThrow(
        describeTemplate(initialTree, { render: Option.none(), prefix: "p", cache: Option.none() }),
      )
      expect(initialDescribed.regions.map((r) => r.name)).toEqual(["words"])

      const controller = new AbortController()
      const run = (eff: Effect.Effect<unknown>) => {
        void Effect.runPromise(eff)
      }
      const mounted = mountDescription(
        {
          document,
          signal: controller.signal,
          services: services as unknown as Context.Context<never>,
          run,
          navigate: () => {},
          back: () => {},
          forward: () => {},
          urlAt: () => Option.some(url),
          link: () => "/projected",
          store: {} as never,
        } as unknown as Parameters<typeof mountDescription>[0],
        Option.none(),
        initialDescribed.node,
      )
      const rootEl = mounted.root as HTMLElement
      document.body.append(rootEl)

      const panelEl = rootEl.querySelector("[role='tabpanel']")!
      const regionEl = rootEl.querySelector("[data-router-region]")!
      expect(panelEl.hasAttribute("hidden")).toBe(true)
      expect(regionEl.querySelector(".skel")?.textContent).toBe("loading…")

      // 2. Page updates the projected region to Ready
      const readyTree = view.describe(makeProps({ _tag: "Ready", value: "streamed words" }))
      const readyDescribed = Result.getOrThrow(
        describeTemplate(readyTree, { render: Option.none(), prefix: "p", cache: Option.none() }),
      )
      mounted.update(readyDescribed.node, false)
      expect(rootEl.querySelector(".done")?.textContent).toBe("streamed words")

      // 3. Component's SubscriptionRef updates (unhiding the tabpanel) -> region DOM & Ready content stay untouched!
      yield* SubscriptionRef.set(label, "tab-b")
      yield* Effect.promise(() =>
        expect.poll(() => rootEl.querySelector("[role='tabpanel']")?.hasAttribute("hidden")).toBe(false),
      )
      expect(rootEl.querySelector("[data-router-region]")).toBe(regionEl)
      expect(rootEl.querySelector(".done")?.textContent).toBe("streamed words")

      controller.abort()
      rootEl.remove()
    }),
)

it.effect("a server writes it once, with what its refs hold as the request is drawn", () =>
  Effect.gen(function* () {
    const frame = Query.define("test/follows/frame", { success: Schema.Null, fetch: () => Effect.succeed(null) })
    const layout = Route.define({ id: "layout", query: () => Route.query(frame, {}), provides: Counter.layer })
    const Count = Page.component(
      { uses: { counter: Counter }, follows: ({ counter }) => ({ count: counter.count, label: counter.label }) },
      (_props: {}, _services, ui, { count, label }) => ui.el("b", { "data-count": "" }, `${label} ${count}`),
    )
    const child = Route.define({ id: "child", query: () => Route.query(frame, {}) })
    const site = WebRouter.define({
      router: routerOf([{ path: "/", layout, children: [{ path: "c", route: child }] }]),
      pages: {
        layout: {
          views: {
            ready: Page.template(layout, (_page, ui) =>
              ui.el("div", {}, Count(ui, {}), ui.el("main", { "data-router-outlet": "" })),
            ),
          },
        },
        child: { views: { ready: Page.template(child, (_page, ui) => ui.el("i", {}, "child")) } },
      },
    })
    const handle = served(
      ServerRouter.handler(site, { cache: testCache }),
      DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>"),
    )
    const html = yield* Effect.provide(
      Effect.flatMap(handle(new Request("https://app.test/c")), (response) => Effect.promise(() => response.text())),
      headless,
    )
    expect(html).toMatch(/<b data-count="">count 0<\/b>/)
  }),
)

it.live("one that throws leaves the others that changed with it drawn, and is drawn again at its next change", () =>
  Effect.gen(function* () {
    const count = yield* SubscriptionRef.make(1)
    const counter = (id: string, refused: number) =>
      Page.component({ uses: {}, follows: () => ({ count }) }, (_: {}, _services, ui, now) => {
        if (now.count === refused) throw new Error(`${id} cannot draw ${refused}`)
        return ui.el("p", { id }, String(now.count))
      })
    const [Before, Broken, After] = [counter("before", 0), counter("broken", 2), counter("after", 0)]
    const page = Page.define({
      path: "/",
      view: (_, ui) => ui.el("div", {}, Before(ui, {}), Broken(ui, {}), After(ui, {})),
    })
    const root = document.createElement("main")
    yield* Effect.acquireRelease(
      Effect.promise(() =>
        start(App.define({ pages: [page] }), { root, navigation: Navigation.layerMemory("https://app.test/") }),
      ),
      (running) => Effect.promise(() => running.dispose()),
    )
    const shown = () => Array.from(root.querySelectorAll("p"), (one) => one.textContent)
    yield* Effect.promise(() => expect.poll(shown).toEqual(["1", "1", "1"]))
    yield* SubscriptionRef.set(count, 2)
    yield* Effect.promise(() => expect.poll(shown).toEqual(["2", "1", "2"]))
    yield* SubscriptionRef.set(count, 3)
    yield* Effect.promise(() => expect.poll(shown).toEqual(["3", "3", "3"]))
  }),
)
