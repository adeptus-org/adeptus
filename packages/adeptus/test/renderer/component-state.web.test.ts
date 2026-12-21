// @vitest-environment happy-dom
import { Boolean as Bool, Context, Effect, Option, Result, Schema, SubscriptionRef } from "effect"
import { expect, it, onTestFinished } from "@effect/vitest"
import { Query, Route } from "../../src"
import { inspectionContext, makeInspection } from "../../src/dom/Inspection"
import { RenderId, viewScope } from "../../src/renderer"
import { renderer, renderTemplate } from "../../src/renderer/template"
import { Page, type ReadyProps } from "../../src/web"

const word = Query.define("test/local/word", { success: Schema.String, fetch: () => Effect.succeed("word") })
const route = Route.define({
  id: "local",
  load: () => Effect.succeed(["a", "b"]),
  resources: () => ({ word: Route.query(word, {}), later: Route.query(word, {}) }),
})
type Props = ReadyProps<typeof route>
type View = Page.TemplateView<Props, unknown, unknown>

/** Exercise the same page update, SSR and adoption paths as a mounted route. */
const fixture = (services: Context.Context<never> = Context.empty()) => {
  const controller = new AbortController()
  const url = new URL("https://fixture.test/")
  let update: Parameters<Props["onUpdate"]>[0]
  const props: Props = {
    data: ["a", "b"],
    params: {},
    search: {},
    document,
    url,
    services,
    signal: controller.signal,
    resources: { word: { _tag: "Ready", value: "word" }, later: { _tag: "Loading" } },
    routeId: route.id,
    dataKey: route.cacheKey({ params: {}, url }),
    under: { routeId: route.id, href: "/", params: {} },
    href: () => "/",
    onUpdate: (listener) => {
      update = listener
    },
    linkState: () => {},
    navigate: () => {},
    back: () => {},
    forward: () => {},
    urlAt: () => Option.none(),
    actionState: () => {},
    submitState: () => {},
    onPage: () => {},
    beforePage: () => {},
    retryResource: () => {},
    run: (effect) => void Effect.runFork(effect, { signal: controller.signal }),
    follow: () => {},
    store: { update: () => {}, invalidate: () => {} },
  }
  const host = document.createElement("main")
  document.body.append(host)
  onTestFinished(() => {
    controller.abort()
    host.remove()
  })
  const render = (view: View) =>
    renderTemplate(view, props, {
      render: RenderId.make("test"),
      scope: viewScope("page", Option.some(route.id)),
      slots: { outlet: Option.none(), frame: Option.none() },
    })
  return {
    host,
    render,
    mount: (view: View) => host.append(renderer.mount(view, props, Option.none())),
    hydrate: (view: View) => renderer.mount(view, props, Option.fromNullishOr(host.firstElementChild)),
    redraw: (data: string[]) => update({ ...props, data }),
    arrive: () => update({ ...props, resources: { ...props.resources, later: { _tag: "Ready", value: "late" } } }),
  }
}

const Field = Page.component({ uses: {} }, ({ label }: { label: string }, _, ui) =>
  ui.el("input", { "aria-label": label }),
)

it("writes textarea values as escaped text and keeps edited fields until the declared value changes", () => {
  const page = fixture()
  const initial = '\r\n</textarea><b> & "draft"\rnext'
  const view = Page.template(route, ({ data }, ui) =>
    ui.el(
      "section",
      {},
      ui.el("textarea", { name: "note", value: data[0] === "a" ? initial : data[0] }),
      ui.el("textarea", { name: "default" }, data[0]),
    ),
  )
  const html = Result.getOrThrow(page.render(view)).html
  expect(html).toContain('<textarea name="note">\n\n&lt;/textarea&gt;&lt;b&gt; &amp; "draft"\nnext</textarea>')
  page.host.innerHTML = html
  const [note, plain] = page.host.querySelectorAll("textarea")
  note.value = "draft"
  note.focus()
  note.setSelectionRange(1, 3)
  plain.value = "another draft"
  page.hydrate(view)
  page.arrive()
  expect(page.host.querySelector("textarea")).toBe(note)
  expect([note.value, note.selectionStart, note.selectionEnd]).toEqual(["draft", 1, 3])
  expect(note.hasAttribute("value")).toBe(false)
  expect(note.defaultValue).toBe('\n</textarea><b> & "draft"\nnext')
  page.redraw(["draft"])
  expect([note.selectionStart, note.selectionEnd]).toEqual([1, 3])
  page.redraw(["replaced"])
  expect([note.value, note.defaultValue, plain.value]).toEqual(["replaced", "replaced", "another draft"])
  page.redraw([""])
  expect([note.value, note.defaultValue]).toEqual(["", ""])
})

it("restores a textarea from local state after switching from preview to edit", async () => {
  const page = fixture()
  const Editor = Page.component({ state: () => ({ preview: false, text: "" }) }, (_, __, { el, state }) =>
    el(
      "section",
      {},
      el("button", { on: { click: () => state.update((s) => ({ ...s, preview: !s.preview })) } }, "Toggle"),
      state.value.preview
        ? el("p", {}, state.value.text)
        : el("textarea", {
            value: state.value.text,
            on: {
              input: (event) => {
                const text = (event.currentTarget as HTMLTextAreaElement).value
                return state.update((s) => ({ ...s, text }))
              },
            },
          }),
    ),
  )
  page.mount(Page.template(route, (_, ui) => Editor(ui, {})))
  const editor = page.host.querySelector("textarea")!
  const toggle = page.host.querySelector("button")!
  const draft = "\ntext <&>\nnext"
  editor.value = draft
  editor.dispatchEvent(new Event("input"))
  toggle.click()
  await expect.poll(() => page.host.querySelector("p")?.textContent).toBe(draft)
  toggle.click()
  await expect.poll(() => page.host.querySelector("textarea")?.value).toBe(draft)
  expect(page.host.querySelector("textarea")).not.toBe(editor)
})

it.each(["", "between"])(
  "keeps an unkeyed field through hydration and a changing sibling (separator %j)",
  (separator) => {
    const page = fixture()
    const view = Page.template(route, ({ data }, ui) =>
      ui.el(
        "section",
        {},
        ui.when(data.includes("a"), () => Field(ui, { label: "a" })),
        separator,
        Field(ui, { label: "b" }),
      ),
    )
    page.host.innerHTML = Result.getOrThrow(page.render(view)).html
    const [a, b] = page.host.querySelectorAll("input")
    a.value = "first"
    b.value = "second"
    b.focus()
    b.setSelectionRange(1, 4)
    page.hydrate(view)
    expect(page.host.querySelectorAll("input")[1]).toBe(b)
    page.redraw(["b"])
    expect(page.host.querySelector("input")).toBe(b)
    page.redraw(["a", "b"])
    expect(page.host.querySelectorAll("input")[1]).toBe(b)
    expect(page.host.querySelector("input")?.value).toBe("")
    expect([document.activeElement, b.value, b.selectionStart, b.selectionEnd]).toEqual([b, "second", 1, 4])
  },
)

it("uses a component key even when the input it draws has no key", () => {
  const page = fixture()
  page.mount(
    Page.template(route, ({ data }, ui) =>
      ui.el("section", {}, ...data.map((label) => Field(ui, { label, key: label }))),
    ),
  )
  const [a, b] = page.host.querySelectorAll("input")
  b.value = "draft"
  page.redraw(["b", "c", "a"])
  expect(page.host.querySelectorAll("input")[0]).toBe(b)
  expect(page.host.querySelectorAll("input")[2]).toBe(a)
  expect(b.value).toBe("draft")
})

const makeCounter = () =>
  Page.component({ state: () => 0 }, (_props, _services, { el, state }) =>
    el(
      "button",
      {
        on: { click: () => state.update((n) => n + 1), dblclick: () => state.set(0) },
      },
      state.value,
    ),
  )
const Counter = makeCounter()

it("adopts independent counters and applies successive updates to the latest value", async () => {
  const page = fixture()
  // Even the same template value, placed twice, describes independent mounts.
  const view = Page.template(route, (_, ui) => {
    const counter = Counter(ui, {})
    return ui.el("section", {}, counter, counter)
  })
  page.host.innerHTML = Result.getOrThrow(page.render(view)).html
  const [a, b] = page.host.querySelectorAll("button")
  expect([a.textContent, b.textContent]).toEqual(["0", "0"])
  expect(page.hydrate(view)).toBe(page.host.firstElementChild)
  a.click()
  a.click()
  b.click()
  await expect.poll(() => [a.textContent, b.textContent]).toEqual(["2", "1"])
  page.redraw(["other"])
  expect(page.host.textContent).toBe("21")
  a.dispatchEvent(new MouseEvent("dblclick"))
  await expect.poll(() => page.host.textContent).toBe("01")
})

it("moves state with keyed rows, then forgets it on removal even if the same key returns", async () => {
  const page = fixture()
  page.mount(Page.template(route, ({ data }, ui) => ui.el("section", {}, ...data.map((key) => Counter(ui, { key })))))
  const [a, b] = page.host.querySelectorAll("button")
  b.click()
  await expect.poll(() => b.textContent).toBe("1")
  page.redraw(["b", "c", "a"])
  expect(page.host.textContent).toBe("100")
  expect(page.host.querySelector("button")).toBe(b)
  expect(page.host.querySelectorAll("button")[2]).toBe(a)
  page.redraw(["a"])
  page.redraw(["a", "b"])
  expect(page.host.textContent).toBe("00")
  expect(page.host.querySelectorAll("button")[1]).not.toBe(b)
})

it.live("scopes a key to its parent and isolates a late write from a removed mount", () =>
  Effect.gen(function* () {
    let increment: Effect.Effect<void> = Effect.void
    const Cell = Page.component({ state: () => 0 }, (_, _services, { el, state }) => {
      increment = state.update((n) => n + 1)
      return el("button", { on: { click: () => state.update((n) => n + 1) } }, state.value)
    })
    const page = fixture()
    page.mount(
      Page.template(route, ({ data }, ui) =>
        ui.el("section", {}, ...data.map((key) => ui.el("div", { key }, Cell(ui, { key: "same" })))),
      ),
    )
    const lateWrite = increment
    const [a, b] = page.host.querySelectorAll("button")
    a.click()
    yield* Effect.promise(() => expect.poll(() => page.host.textContent).toBe("10"))
    page.redraw(["a"])
    page.redraw(["b", "a"])
    yield* lateWrite
    b.click()
    page.host.querySelector("button")!.click()
    yield* Effect.promise(() => expect.poll(() => page.host.textContent).toBe("11"))
  }),
)

it("resets the root on either a changed key or a new component definition with identical markup", async () => {
  const page = fixture()
  const Other = makeCounter()
  page.mount(
    Page.template(route, ({ data }, ui) =>
      Bool.match(data.includes("other"), {
        onTrue: () => Other(ui, { key: data[0] }),
        onFalse: () => Counter(ui, { key: data[0] }),
      }),
    ),
  )
  for (const next of [["b"], ["b", "other"]]) {
    const previous = page.host.querySelector("button")!
    previous.click()
    await expect.poll(() => previous.textContent).toBe("1")
    page.redraw(next)
    expect(page.host.querySelector("button")).not.toBe(previous)
    expect(page.host.textContent).toBe("0")
  }
})

it("keeps the component live when its own redraw replaces its DOM element", async () => {
  const page = fixture()
  const Toggle = Page.component({ state: () => 0 }, (_, _services, { el, state }) => {
    const on = { click: () => state.update((n) => n + 1) }
    return Bool.match(state.value === 0, {
      onTrue: () => el("button", { on }, state.value),
      onFalse: () => el("a", { on }, state.value),
    })
  })
  page.mount(Page.template(route, (_, ui) => Toggle(ui, {})))
  page.host.querySelector("button")!.click()
  await expect.poll(() => page.host.querySelector("a")?.textContent).toBe("1")
  page.host.querySelector("a")!.click()
  await expect.poll(() => page.host.textContent).toBe("2")
})

it("keeps the implicit component position when its root element has its own key", async () => {
  const page = fixture()
  const Local = Page.component({ state: () => 0 }, (_, _services, { el, state }) =>
    el("button", { key: "host", on: { click: () => state.update((n) => n + 1) } }, state.value),
  )
  page.mount(Page.template(route, (_, ui) => ui.el("section", {}, Local(ui, {}))))
  const button = page.host.querySelector("button")!
  button.click()
  await expect.poll(() => button.textContent).toBe("1")
  page.redraw(["other"])
  expect(page.host.querySelector("button")).toBe(button)
  expect(button.textContent).toBe("1")
})

it("retires a replaced child through a transparent wrapper even when both draw an input", () => {
  const page = fixture()
  const Other = Page.component({ uses: {} }, (_, _services, ui) => ui.el("input", { "aria-label": "b" }))
  const Parent = Page.component({ uses: {} }, ({ first }: { first: boolean }, _, ui) =>
    Bool.match(first, { onTrue: () => Field(ui, { label: "a" }), onFalse: () => Other(ui, {}) }),
  )
  page.mount(Page.template(route, ({ data }, ui) => Parent(ui, { first: data.includes("a") })))
  const input = page.host.querySelector("input")!
  input.value = "private"
  page.redraw(["b"])
  const next = page.host.querySelector("input")!
  expect(next).not.toBe(input)
  expect(next.value).toBe("")
  expect(next.getAttribute("aria-label")).toBe("b")
})

const Label = Context.Service<SubscriptionRef.SubscriptionRef<string>>("test/local/Label")

it.live("follows the ref selected by current props through SSR, new props and inspector edits", () =>
  Effect.gen(function* () {
    const a = yield* SubscriptionRef.make("A")
    const b = yield* SubscriptionRef.make("B")
    const labels = Context.Service<{ a: typeof a; b: typeof b }>("test/local/Labels")
    const inspection = makeInspection()
    const page = fixture(Context.make(labels, { a, b }).pipe(Context.merge(inspectionContext(inspection))))
    let draws = 0
    const Row = Page.component(
      {
        state: () => 0,
        uses: { labels },
        follows: ({ labels }, props: { name: string }) => {
          expect(props).not.toHaveProperty("key")
          return { text: props.name === "a" ? labels.a : labels.b }
        },
      },
      (props, _, { el, state }, { text }) => {
        draws++
        return el("button", { on: { click: () => state.update((n) => n + 1) } }, props.name, text, state.value)
      },
    )
    const view = Page.template(route, ({ data }, ui) => Row(ui, { key: "fixed", name: data[0] }))
    page.host.innerHTML = Result.getOrThrow(page.render(view)).html
    const row = page.host.querySelector("button")!
    expect(row.textContent).toBe("aA0")
    expect(page.hydrate(view)).toBe(row)
    row.click()
    yield* Effect.promise(() => expect.poll(() => row.textContent).toBe("aA1"))
    page.redraw(["b"])
    expect(row.textContent).toBe("bB1")
    const previous = draws
    yield* SubscriptionRef.set(a, "X")
    yield* SubscriptionRef.set(b, "Y")
    yield* Effect.promise(() => expect.poll(() => row.textContent).toBe("bY1"))
    expect(draws).toBe(previous + 1)
    const handle = Option.getOrThrow(inspection.inspectElement(page.host, row).component)
    handle.setProps({ name: "a" })
    handle.redraw()
    expect(handle.getFollows()).toEqual({ text: "X" })
    yield* handle.setFollow("text", "Z")
    yield* Effect.promise(() => expect.poll(() => row.textContent).toBe("aZ1"))
    handle.resetProps()
    handle.redraw()
    expect(row.textContent).toBe("bY1")
  }),
)

it.live("keeps a followed component live through a transparent wrapper", () =>
  Effect.gen(function* () {
    const label = yield* SubscriptionRef.make("old")
    const page = fixture(Context.make(Label, label))
    const Row = Page.component(
      { uses: { label: Label }, follows: ({ label }) => ({ text: label }) },
      (_, _services, { el }, { text }) => el("span", {}, text),
    )
    const Parent = Page.component({ uses: {} }, (_, _services, ui) => Row(ui, {}))
    page.mount(Page.template(route, (_, ui) => Parent(ui, {})))
    const span = page.host.querySelector("span")!
    expect(span.textContent).toBe("old")
    for (const value of ["new", "newer"]) {
      yield* SubscriptionRef.set(label, value)
      yield* Effect.promise(() => expect.poll(() => span.textContent).toBe(value))
    }
  }),
)

it.live("preserves local state through a parent's redraw, a followed value and new props", () =>
  Effect.gen(function* () {
    const label = yield* SubscriptionRef.make("old")
    const page = fixture(Context.make(Label, label))
    const Row = Page.component(
      {
        state: () => 0,
        uses: { label: Label },
        follows: ({ label }) => ({ text: label }),
      },
      ({ name }: { name: string }, _, { el, state }, { text }) =>
        el("button", { on: { click: () => state.update((n) => n + 1) } }, name, text, state.value),
    )
    const Parent = Page.component({ state: () => 0 }, (props: { name: string }, _, ui) =>
      ui.el("article", {}, ui.el("button", { on: { click: () => ui.state.set(2) } }, ui.state.value), Row(ui, props)),
    )
    page.mount(Page.template(route, ({ data }, ui) => Parent(ui, { name: data[0] })))
    const [parent, row] = page.host.querySelectorAll("button")
    row.click()
    yield* Effect.promise(() => expect.poll(() => row.textContent).toBe("aold1"))
    parent.click()
    yield* Effect.promise(() => expect.poll(() => page.host.textContent).toBe("2aold1"))
    yield* SubscriptionRef.set(label, "new")
    yield* Effect.promise(() => expect.poll(() => page.host.textContent).toBe("2anew1"))
    page.redraw(["b"])
    expect(page.host.textContent).toBe("2bnew1")
    row.click()
    yield* Effect.promise(() => expect.poll(() => page.host.textContent).toBe("2bnew2"))
  }),
)

it("keeps a live stateful branch when another streamed region arrives", async () => {
  const page = fixture()
  page.mount(
    Page.template(route, ({ resources }, ui) =>
      ui.el(
        "article",
        {},
        ui.stream(resources.word, { ready: () => Counter(ui, {}), loading: () => "", error: () => "" }),
        ui.stream(resources.later, { ready: (value) => value, loading: () => "", error: () => "" }),
      ),
    ),
  )
  const button = page.host.querySelector("button")!
  button.click()
  await expect.poll(() => button.textContent).toBe("1")
  page.arrive()
  expect(page.host.textContent).toBe("1late")
  button.click()
  await expect.poll(() => page.host.textContent).toBe("2late")
})

it("rejects duplicate sibling keys as a typed template error before writing HTML", () => {
  const page = fixture()
  const view = Page.template(route, (_, ui) => ui.el("div", {}, Counter(ui, { key: "a" }), Counter(ui, { key: "a" })))
  expect(Option.getOrThrow(Result.getFailure(page.render(view)))).toMatchObject({
    _tag: "InvalidTemplate",
    reason: "DuplicateKey",
  })
})

it("gives directly composed components independent state on a single host", async () => {
  const page = fixture()
  const Inner = Page.component(
    { state: () => 0 },
    (props: { outer: number; advance: Effect.Effect<void> }, _, { el, state }) =>
      el(
        "button",
        { on: { click: () => state.update((n) => n + 1), dblclick: () => props.advance } },
        props.outer,
        "/",
        state.value,
      ),
  )
  const Outer = Page.component({ state: () => 0 }, (props: { id: string }, _, ui) =>
    Inner(ui, { key: props.id, outer: ui.state.value, advance: ui.state.update((n) => n + 1) }),
  )
  const Wrapper = Page.component({ uses: {} }, (props: { id: string }, _, ui) => Outer(ui, props))
  const view = Page.template(route, ({ data }, ui) => Wrapper(ui, { id: data[0] }))
  page.host.innerHTML = Result.getOrThrow(page.render(view)).html
  const button = page.host.querySelector("button")!
  expect(page.hydrate(view)).toBe(button)
  button.click()
  await expect.poll(() => button.textContent).toBe("0/1")
  button.dispatchEvent(new MouseEvent("dblclick"))
  await expect.poll(() => button.textContent).toBe("1/1")
  page.redraw(["b"])
  expect(page.host.textContent).toBe("1/0")
  page.redraw(["a"])
  expect(page.host.textContent).toBe("1/0")
})

it("replaces an inner keyed input even if its outer component keeps the same key", () => {
  const page = fixture()
  const Inner = Page.component({ state: () => 0 }, (_, _services, ui) => ui.el("input", {}))
  const Outer = Page.component({ state: () => 0 }, (props: { id: string }, _, ui) => Inner(ui, { key: props.id }))
  page.mount(Page.template(route, ({ data }, ui) => Outer(ui, { key: "outer", id: data[0] })))
  const a = page.host.querySelector("input")!
  a.value = "draft a"
  page.redraw(["b"])
  const b = page.host.querySelector("input")!
  expect(b).not.toBe(a)
  expect(b.value).toBe("")
})

it("initializes each mount's state once, from the props of its first draw without the key", () => {
  const seen: Array<unknown> = []
  const Row = Page.component(
    {
      state: (props: { id: string; label: string }) => {
        seen.push(props)
        return `control-${props.id}-${props.label}`
      },
    },
    ({ label }, _, ui) => ui.el("li", { id: ui.state.value }, label),
  )
  const page = fixture()
  page.mount(
    Page.template(route, ({ data }, ui) =>
      ui.el(
        "ul",
        {},
        Row(ui, { key: "first", id: "a", label: data[0] ?? "" }),
        Row(ui, { key: data[1] ?? "", id: "b", label: data[1] ?? "" }),
      ),
    ),
  )
  const rows = () => Array.from(page.host.querySelectorAll("li"), (row) => [row.id, row.textContent])
  expect(seen).toEqual([
    { id: "a", label: "a" },
    { id: "b", label: "b" },
  ])
  // The first row keeps its key and its state. The second has another key: another mount.
  page.redraw(["c", "d"])
  expect(rows()).toEqual([
    ["control-a-a", "c"],
    ["control-b-d", "d"],
  ])
})
