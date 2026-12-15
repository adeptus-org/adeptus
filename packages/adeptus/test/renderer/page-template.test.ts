// @vitest-environment happy-dom
import { Context, Effect, Option, Result, Schema } from "effect"
import { expect, expectTypeOf, it, vi } from "@effect/vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter, start } from "../../src/web"
import type { ReadyProps } from "../../src/web"
import { RenderId, viewScope } from "../../src/renderer"
import { renderer as templateRenderer, renderTemplate } from "../../src/renderer/template"
import type { TemplateView } from "../../src/renderer/template"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { memoryCache } from "../support/defaults"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const words = Query.define("test/template/words", {
  args: {},
  success: Schema.Array(Schema.String),
  fetch: () => Effect.succeed([]),
})
const route = Route.define({
  id: "template",
  load: () => Effect.succeed("title"),
  resources: () => ({ left: Route.query(words, {}), right: Route.query(words, {}) }),
})
type Props = ReadyProps<typeof route>
type Update = Parameters<Props["onUpdate"]>[0]
const fixture = (resources: Props["resources"]) => {
  const controller = new AbortController()
  let update: Update
  const url = new URL("https://fixture.test/")
  const props: Props = {
    data: "title",
    resources,
    params: {},
    search: {},
    document,
    url,
    signal: controller.signal,
    routeId: route.id,
    dataKey: route.cacheKey({ params: {}, url }),
    under: { routeId: route.id, href: "/", params: {} },
    href: () => "/",
    onUpdate: (run) => {
      update = run
    },
    linkState: () => {},
    navigate: () => {},
    back: () => {},
    forward: () => {},
    urlAt: () => Option.none(),
    actionState: () => {},
    submitState: () => {},
    onPage: () => {},
    beforePage: () => undefined,
    retryResource: () => undefined,
    run: (effect) => void Effect.runFork(effect, { signal: controller.signal }),
    follow: () => undefined,
    services: Context.empty(),
    store: { update: () => {}, invalidate: () => {} },
  }
  return {
    props,
    update: (next: Props["resources"], data = props.data) => update({ ...props, data, resources: next }),
    close: () => controller.abort(),
  }
}
const loading = { _tag: "Loading" } as const
/** A template written by a server's render, as the server router asks for it. */
const rendered = <P>(view: TemplateView<P, unknown, unknown>, props: P, render: string) =>
  Result.getOrThrow(
    renderTemplate(view, props, {
      render: RenderId.make(render),
      scope: viewScope("page", Option.some("template")),
      slots: { outlet: Option.none(), frame: Option.none() },
    }),
  )
/** A template adopting the element its server wrote. */
const adopted = <P extends Props>(view: TemplateView<P>, props: P, root: Element) =>
  templateRenderer.mount(view, props, Option.some(root))
const ready = (value: readonly string[]) => ({ _tag: "Ready" as const, value })

it("infers streamable keys and branch values from the route's resource queries", () => {
  const view = Page.template(route, (page, { el, stream }) => {
    expectTypeOf<keyof typeof page.resources>().toEqualTypeOf<"left" | "right">()
    expectTypeOf(page.data).not.toMatchTypeOf<typeof page.resources.left>()
    expect(Reflect.set(page.resources, "left", page.resources.right)).toBe(false)
    expect(Reflect.set(page, "resources", {})).toBe(false)
    return el(
      "section",
      {},
      stream(page.resources.left, {
        loading: () => "pending",
        ready(words) {
          expectTypeOf(words).toEqualTypeOf<readonly string[]>()
          return words.join(" ")
        },
        error(problem) {
          expectTypeOf(problem).toEqualTypeOf<Extract<Props["resources"]["left"], { _tag: "Failed" }>["error"]>()
          return problem.message
        },
      }),
    )
  })
  const client = fixture({ left: ready(["hello", "world"]), right: loading })
  expect(rendered(view, client.props, "typed").html).toContain("hello world")
  client.close()
})

it("preserves sibling branch work, keyed nodes and edited controls during hydration and updates", () => {
  let leftDraws = 0
  const clicked = vi.fn()
  const view = Page.template(route, (page, { el, stream }) =>
    el(
      "section",
      {},
      el("input", { name: "note", value: "server" }),
      stream(page.resources.left, {
        loading: () => "…",
        error: (error) => error.message,
        ready: (values) => {
          leftDraws++
          return el(
            "ul",
            {},
            ...values.map((value, index) => el("li", { key: value, on: { click: () => clicked(index) } }, value)),
          )
        },
      }),
      stream(page.resources.right, {
        loading: () => "…",
        error: (error) => error.message,
        ready: (values) => values.join(","),
      }),
    ),
  )
  const left = ready(["a", "b", "c"])
  const client = fixture({ left, right: loading })
  const server = rendered(view, client.props, "test")
  document.body.innerHTML = server.html
  const root = document.body.firstElementChild!
  const input = root.querySelector("input")!
  const row = root.querySelector("li")!
  input.focus()
  input.value = "my draft"
  input.setSelectionRange(1, 4)
  expect(adopted(view, client.props, root)).toBe(root)
  expect(leftDraws).toBe(2)
  client.update({ left, right: ready(["done"]) })
  expect(leftDraws).toBe(2)
  client.update({ left: ready(["c", "a", "b"]), right: ready(["done"]) })
  expect(root.querySelectorAll("li")[1]).toBe(row)
  row.click()
  expect(clicked).toHaveBeenLastCalledWith(1)
  expect(root.querySelector("input")).toBe(input)
  expect([document.activeElement, input.value, input.selectionStart, input.selectionEnd]).toEqual([
    input,
    "my draft",
    1,
    4,
  ])
  client.close()
  row.click()
  expect(clicked).toHaveBeenCalledTimes(1)
})

it("escapes the payload of a late region, and rejects unsupported nested stream regions", () => {
  const client = fixture({ left: loading, right: loading })
  const view = Page.template(route, (page, { el, stream }) =>
    el(
      "section",
      {},
      stream(page.resources.left, {
        loading: () => "…",
        error: (error) => error.message,
        ready: (values) => el("p", { title: values[0] }, values[0]),
      }),
    ),
  )
  const region = rendered(view, client.props, "test").regions[0]!
  expect(Effect.runSync(region.html(ready(['a < b & "x"'])))).toBe(
    '<p title="a &lt; b &amp; &quot;x&quot;">a &lt; b &amp; "x"</p>',
  )
  const nested = Page.template(route, (page, { el, stream }) =>
    el(
      "section",
      {},
      stream(page.resources.left, {
        loading: () => "…",
        error: () => "",
        ready: () =>
          el(
            "p",
            {},
            stream(page.resources.right, {
              loading: () => "…",
              error: () => "",
              ready: () => "",
            }),
          ),
      }),
    ),
  )
  expect(Effect.runSync(Effect.flip(rendered(nested, client.props, "test").regions[0]!.html(ready([]))))).toMatchObject(
    { _tag: "InvalidTemplate", reason: "NestedRegion" },
  )
})

it("repairs stale attributes, preserves a draft until its declared value changes, and replaces ref callbacks", () => {
  const calls: string[] = []
  const client = fixture({ left: loading, right: loading })
  const onChange = Page.ref<HTMLInputElement, string>()((node, value, _tools, signal) =>
    Effect.sync(() => {
      node.addEventListener("change", () => calls.push(value), { signal })
    }),
  )
  const view = Page.template(route, (page, { el }) =>
    el(
      "div",
      {},
      el("input", { type: "search", value: page.data, ref: onChange(page.data) }),
      el("input", { type: "checkbox", checked: page.data === "new" }),
    ),
  )
  document.body.innerHTML = rendered(view, client.props, "test").html
  const root = document.body.firstElementChild!
  const input = root.querySelector<HTMLInputElement>("input[type=search]")!
  const check = root.querySelector<HTMLInputElement>("input[type=checkbox]")!
  input.hidden = true
  input.value = "user draft"
  check.checked = true
  adopted(view, client.props, root)
  expect(input.hidden).toBe(false)
  expect(input.value).toBe("user draft")
  client.update({ left: ready(["done"]), right: loading })
  expect(input.value).toBe("user draft")
  check.checked = false
  client.update({ left: loading, right: loading }, "new")
  expect([input.value, check.checked]).toEqual(["new", true])
  input.dispatchEvent(new Event("change"))
  client.close()
  input.dispatchEvent(new Event("change"))
  expect(calls).toEqual(["new"])
})

it("waits for a split payload, adopts a nested layout, frame and page, and keeps the edited layout on navigation", async () => {
  const query = Query.define("test/template-adopt/layout", {
    staleTime: "1 minute",
    success: Schema.String,
    fetch: () => Effect.succeed("layout"),
  })
  const title = Query.define("test/template-adopt/page", {
    staleTime: "1 minute",
    success: Schema.String,
    fetch: () => Effect.succeed("page"),
  })
  const layout = Route.define({ id: "outer", query: () => Route.query(query, {}) })
  const page = Route.define({ id: "detail", query: () => Route.query(title, {}) })
  const sibling = Route.define({ id: "settings", load: () => Effect.succeed("settings") })
  const announced: string[] = []
  const announce = Page.ref<HTMLElement, string>()((_node, value, tools) =>
    Effect.sync(() => {
      tools.onPage((info) => announced.push(value + ":" + info.routeId))
    }),
  )
  const app = WebRouter.define({
    router: routerOf([{ path: "/", layout, index: page, children: [{ path: "settings", route: sibling }] }]),
    pages: {
      outer: {
        views: {
          ready: Page.template(layout, (p, { el, when }) =>
            el(
              "section",
              { ref: announce(p.data) },
              el("textarea", {}),
              when(p.data === "updated", () => el("main", {}, "updated")),
              el("main", { "data-router-outlet": "" }),
            ),
          ),
        },
      },
      detail: {
        views: {
          frame: Page.screen((_, { el }) => el("article", { "data-router-slot": "" })),
          ready: Page.template(page, (p, { el }) => el("h1", {}, p.data)),
        },
      },
      settings: { views: { ready: Page.template(sibling, (p, { el }) => el("h2", {}, p.data)) } },
    },
  })
  const href = "https://app.test/"
  const template =
    '<!doctype html><html><body><div id="host"> <!--router-view--> </div><!--router-tail--></body></html>'
  const response = await Effect.runPromise(
    Effect.provide(
      served(ServerRouter.handler(app, { cache: memoryCache }), DocumentShell.layer(template))(new Request(href)),
      headless,
    ),
  )
  const parsed = new DOMParser().parseFromString(await response.text(), "text/html")
  document.body.innerHTML = parsed.body.innerHTML
  const state = document.getElementById("router-state")!
  state.id = "custom-state"
  const payload = state.textContent!
  state.textContent = payload.slice(0, -1)
  const host = document.getElementById("host")!
  const outer = host.querySelector("section")!
  const frame = host.querySelector("article")!
  const heading = host.querySelector("h1")!
  const draft = host.querySelector("textarea")!
  draft.value = "pre-hydration"
  draft.focus()
  const parsing = vi.spyOn(document, "readyState", "get").mockReturnValue("loading")
  const boot = start(app, {
    root: "#host",
    hydrate: "custom-state",
    cache: Caches.memory,
    navigation: Navigation.layerMemory(href),
  })
  try {
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(announced).toEqual([])
    state.firstChild!.textContent += payload.slice(-1)
    const mounted = await boot
    try {
      expect(host.querySelector("section")).toBe(outer)
      expect(host.querySelector("article")).toBe(frame)
      expect(host.querySelector("h1")).toBe(heading)
      expect(document.activeElement).toBe(draft)
      await Effect.runPromise(
        mounted.router.store.update(layout.cacheKey({ params: {}, url: new URL(href) }), () => "updated"),
      )
      await expect.poll(() => announced).toContain("updated:detail")
      expect(host.querySelector("h1")).toBe(heading)
      announced.length = 0
      await mounted.navigate("/settings")
      expect(new Set(announced)).toEqual(new Set(["updated:settings"]))
      expect(host.querySelector("textarea")).toBe(draft)
      expect(draft.value).toBe("pre-hydration")
      expect(host.querySelector("article")).toBeNull()
      expect(host.querySelector("h2")?.textContent).toBe("settings")
    } finally {
      await mounted.dispose()
    }
  } finally {
    parsing.mockRestore()
    document.body.replaceChildren()
  }
})

it("rejects an incompatible late patch before running the route's branch", () => {
  const renderedValues = vi.fn()
  const view = Page.template(route, (page, ui) =>
    ui.el(
      "p",
      {},
      ui.stream(page.resources.left, {
        loading: () => "pending",
        error: (e) => e.message,
        ready: (values) => {
          renderedValues(values)
          return values.join(",")
        },
      }),
    ),
  )
  const client = fixture({ left: loading, right: loading })
  const writer = rendered(view, client.props, "foreign-value").regions[0]!
  expect(Effect.runSync(Effect.flip(writer.html({ _tag: "Ready", value: 42 })))).toMatchObject({
    _tag: "InvalidTemplate",
    reason: "InvalidResource",
  })
  expect(renderedValues).toHaveBeenCalledTimes(0)
  expect(Effect.runSync(writer.html(ready(["correct"])))).toBe("correct")
  expect(renderedValues).toHaveBeenCalledTimes(1)
  client.close()
})

it("refuses a copied resource with another name before registering a stream region", () => {
  const view = Page.template(route, (page, ui) =>
    ui.el(
      "p",
      {},
      ui.stream(
        // @ts-expect-error A plain object cannot provide a reference issued for this resource.
        { ...page.resources.left, name: "right" },
        {
          loading: () => "pending",
          error: () => "failed",
          ready: () => "ready",
        },
      ),
    ),
  )
  const client = fixture({ left: loading, right: loading })
  expect(() => rendered(view, client.props, "foreign-name")).toThrow("UnknownResource")
  client.close()
})

export function readyScreenOnlyReadsServerProps() {
  return Page.screen<Props>((page, ui) => {
    // @ts-expect-error Browser callbacks cannot run while writing this page on the server.
    page.onUpdate(() => undefined)
    return ui.el("h1", {}, page.data)
  })
}

it.effect("renders a ready Page.screen using its server props", () =>
  Effect.gen(function* () {
    const query = Query.define("test/template/screen-data", {
      success: Schema.String,
      fetch: () => Effect.succeed("server title"),
    })
    const page = Route.define({ id: "title", query: () => Route.query(query, {}) })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: {
        title: { views: { ready: Page.screen<ReadyProps<typeof page>>((props, ui) => ui.el("h1", {}, props.data)) } },
      },
    })
    const shell = "<!doctype html><html><body><main><!--router-view--></main><!--router-tail--></body></html>"
    const response = yield* served(
      ServerRouter.handler(app, { cache: memoryCache }),
      DocumentShell.layer(shell),
    )(new Request("https://template.test/")).pipe(Effect.provide(headless))
    const doc = new DOMParser().parseFromString(yield* Effect.promise(() => response.text()), "text/html")
    expect(doc.querySelector("main h1")?.textContent).toBe("server title")
    expect(JSON.parse(doc.querySelector("#router-state")!.textContent!).rendered).toBe(true)
  }),
)

it("rejects a region from a previous draw even when that page has a resource with the same name", () => {
  const client = fixture({ left: loading, right: loading })
  const original = Page.template(route, (page, ui) =>
    ui.el(
      "p",
      {},
      ui.stream(page.resources.left, {
        loading: () => "pending",
        error: (e) => e.message,
        ready: (values) => values.join(","),
      }),
    ),
  ).describe(client.props)
  const reused = Page.template(route, () => original)
  expect(() => rendered(reused, client.props, "old-region")).toThrow("UnknownResource")
  client.close()
})

const otherWords = Route.define({
  id: "other-words",
  load: () => Effect.succeed("other"),
  resources: () => ({ left: Route.query(words, {}) }),
})
export const sharedWordsView = <R extends typeof route | typeof otherWords>(member: R) =>
  Page.template(member, (page, ui) => {
    const current = ui.read(page.resources.left)
    return ui.el(
      "p",
      {},
      current._tag === "Ready" ? current.value.join(",") : "pending",
      ui.stream(page.resources.left, {
        loading: () => "",
        error: (e) => e.message,
        ready: (values) => values.join(","),
      }),
    )
  })

it("keeps template failures as the renderer's cause for both an initial write and a streamed region", () => {
  const client = fixture({ left: loading, right: loading })
  const view = Page.template(route, (page, ui) =>
    ui.el(
      "p",
      {},
      ui.stream(page.resources.left, {
        loading: () => "pending",
        error: () => "failed",
        ready: (values) => values.join(","),
      }),
    ),
  )
  const input = { ...client.props, _tag: "Ready" as const }
  const target = { render: RenderId.make("adapter"), scope: viewScope("page", Option.some("template")) }
  const missing = templateRenderer.render(view, input, {
    ...target,
    slots: { outlet: Option.some("child"), frame: Option.none() },
  })
  expect(Effect.runSync(Effect.scoped(Effect.flip(missing)))).toMatchObject({
    _tag: "ViewRenderFailed",
    cause: { _tag: "InvalidTemplate", reason: "MissingSlot" },
  })
  const rendered = templateRenderer.render(view, input, {
    ...target,
    slots: { outlet: Option.none(), frame: Option.none() },
  })
  const { regions } = Option.getOrThrow(Effect.runSync(Effect.scoped(rendered)))
  expect(Effect.runSync(Effect.flip(regions[0]!.html({ _tag: "Ready", value: 42 })))).toMatchObject({
    _tag: "ViewRenderFailed",
    cause: { _tag: "InvalidTemplate", reason: "InvalidResource" },
  })
  client.close()
})

it("adopts and updates SVG refs in their own namespace, replacing an HTML namesake", () => {
  const client = fixture({ left: loading, right: loading })
  const mounted: Array<SVGCircleElement> = []
  const track = Page.ref<SVGCircleElement>()((circle) =>
    Effect.sync(() => {
      mounted.push(circle)
    }),
  )
  const view = Page.template(route, (page, ui) =>
    ui.svg(
      "svg",
      { viewBox: "0 0 100 100" },
      ui.svg("circle", { ref: track(), r: page.data === "small" ? 10 : 25 }),
      ui.svg("a", { href: "#link" }),
    ),
  )
  document.body.innerHTML = rendered(view, client.props, "svg").html
  const root = document.body.firstElementChild!
  const circle = root.querySelector("circle")
  const htmlLink = document.createElement("a")
  root.querySelector("a")!.replaceWith(htmlLink)
  adopted(view, client.props, root)
  expect(mounted).toHaveLength(1)
  expect(mounted[0]).toBe(circle)
  expect(mounted[0]!.namespaceURI).toBe("http://www.w3.org/2000/svg")
  expect(root.querySelector("a")?.namespaceURI).toBe("http://www.w3.org/2000/svg")
  expect(htmlLink.isConnected).toBe(false)
  client.update({ left: loading, right: loading }, "small")
  expect(mounted).toHaveLength(1)
  expect(mounted[0]).toBe(circle)
  expect(circle?.getAttribute("r")).toBe("10")
  client.close()
})
