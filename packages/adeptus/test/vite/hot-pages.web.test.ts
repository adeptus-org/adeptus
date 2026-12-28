// @vitest-environment happy-dom
import { Effect, Schema } from "effect"
import { FormAction } from "../../src"
import { expect, it } from "vitest"
import * as Navigation from "../../src/navigation"
import { App, Page, RouterStatus, start } from "../../src/web"

// A component of a module the edit did not touch: the same definition in both loads.
const Counter = Page.component({ state: () => 0 }, (_props, _services, { el, state }) =>
  el("button", { on: { click: () => state.update((n) => n + 1) } }, state.value),
)

/** One load of the app's code: its views say `title`, its routes are the same. */
const load = (title: string) => {
  const note = Page.define({
    path: "/notes/:id",
    params: { id: Schema.String },
    load: ({ params }) => Effect.succeed("note " + params.id),
    view: (page, ui) =>
      ui.el("section", {}, ui.el("h1", {}, title + " " + page.data), ui.el("input", { name: "q" }), Counter(ui, {})),
  })
  const shell = App.layout({
    path: "/",
    view: (_, ui) => ui.el("main", {}, ui.el("nav", {}, title), ui.outlet()),
    pages: [note],
  })
  return App.define({ pages: [shell] })
}

it("draws another load's views over the screen, keeping what is typed, components' state and the router", async () => {
  document.body.innerHTML = '<div id="view"></div>'
  const running = await start(load("One"), {
    root: "#view",
    navigation: Navigation.layerMemory("https://app.test/notes/7"),
  })
  try {
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("One note 7")
    const input = document.querySelector("input")!
    input.value = "draft"
    const button = document.querySelector("button")!
    button.click()
    button.click()
    await expect.poll(() => button.textContent).toBe("2")
    const screen = running.snapshot().screen

    expect(await running.replace(load("Two"))).toBe("redrawn")
    expect(document.querySelector("h1")?.textContent).toBe("Two note 7")
    expect(document.querySelector("nav")?.textContent).toBe("Two")
    expect(document.querySelector("input")).toBe(input)
    expect(input.value).toBe("draft")
    expect(document.querySelector("button")).toBe(button)
    expect(button.textContent).toBe("2")
    // The router kept its screen: nothing was loaded or decided again.
    expect(running.snapshot().screen).toBe(screen)

    // The new views go on drawing what comes next.
    await running.navigate("/notes/8")
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("Two note 8")
  } finally {
    await running.dispose()
  }
})

it("draws another load's views in place when they link to its own pages", async () => {
  const linking = (title: string) => {
    const note = Page.define({
      path: "/notes/:id",
      params: { id: Schema.String },
      load: ({ params }) => Effect.succeed("note " + params.id),
      view: (page, ui) => ui.el("h1", {}, page.data),
    })
    const shell = App.layout({
      path: "/",
      view: (page, ui) => ui.el("main", {}, ui.el("a", { href: page.href(note, { id: "8" }) }, title), ui.outlet()),
      pages: [note],
    })
    return App.define({ pages: [shell] })
  }
  document.body.innerHTML = '<div id="view"></div>'
  const running = await start(linking("One"), {
    root: "#view",
    navigation: Navigation.layerMemory("https://app.test/notes/7"),
  })
  const link = () => [document.querySelector("a")?.textContent, document.querySelector("a")?.getAttribute("href")]
  try {
    await expect.poll(link).toEqual(["One", "/notes/8"])
    // More than one edit: each load has pages of its own.
    for (const title of ["Two", "Three"]) {
      expect(await running.replace(linking(title))).toBe("redrawn")
      expect(link()).toEqual([title, "/notes/8"])
    }
    await running.navigate("/notes/8")
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("note 8")
    expect(link()).toEqual(["Three", "/notes/8"])
  } finally {
    await running.dispose()
  }
})

it("runs another load's form actions, and tells its views how they went", async () => {
  // The form is of the edited module: each load declares a contract of its own.
  const saving = (title: string) => {
    const save = FormAction.define({
      input: Schema.Struct({ title: Schema.String }),
      success: Schema.String,
      error: Schema.String,
    })
    const note = Page.define({
      path: "/note",
      actions: ({ action }) => ({ save: action({ ...save, run: ({ input }) => Effect.succeed(input.title) }) }),
      view: (_, ui) => ui.el("h1", {}, title + " "),
    })
    const Report = Page.component(
      {
        uses: { status: RouterStatus },
        follows: ({ status }) => ({ byPage: status.action(note, "save"), byForm: status.form(save) }),
      },
      (_, __, ui, { byPage, byForm }) => ui.el("output", {}, byPage._tag + " " + byForm._tag),
    )
    const shell = App.layout({
      path: "/",
      view: (_, ui) => ui.el("main", {}, ui.el("div", {}, ui.outlet()), Report(ui, {})),
      pages: [note],
    })
    return { app: App.define({ pages: [shell] }), note }
  }
  document.body.innerHTML = '<div id="view"></div>'
  const first = saving("One")
  const running = await start(first.app, {
    root: "#view",
    navigation: Navigation.layerMemory("https://app.test/note"),
  })
  const drawn = () => document.querySelector("main")?.textContent
  try {
    await expect.poll(drawn).toBe("One Idle Idle")
    let before = first
    for (const title of ["Two", "Three"]) {
      const next = saving(title)
      expect(await running.replace(next.app)).toBe("redrawn")
      expect(await running.act(next.note, "save", "/note", { title })).toBe(title)
      await expect.poll(drawn).toBe(title + " Succeeded Succeeded")
      before = next
    }
    // Only the latest load stands for the app's own, which goes on running.
    const last = saving("Four")
    expect(await running.replace(last.app)).toBe("redrawn")
    await expect(running.act(before.note, "save", "/note", { title: "Old" })).rejects.toMatchObject({
      _tag: "RouteNotFound",
    })
    expect(await running.act(first.note, "save", "/note", { title: "Own" })).toBe("Own")
  } finally {
    await running.dispose()
  }
})

it("asks for a reload when the routes changed, or what it is given is no app", async () => {
  document.body.innerHTML = '<div id="view"></div>'
  const running = await start(load("One"), {
    root: "#view",
    navigation: Navigation.layerMemory("https://app.test/notes/7"),
  })
  try {
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("One note 7")
    const moved = App.define({
      pages: [Page.define({ path: "/elsewhere", view: (_, ui) => ui.el("h1", {}, "Elsewhere") })],
    })
    expect(await running.replace(moved)).toBe("reload")
    const loaderChanged = App.define({
      pages: [
        App.layout({
          path: "/",
          view: (_, ui) => ui.outlet(),
          pages: [
            Page.define({
              path: "/notes/:id",
              params: { id: Schema.String },
              load: ({ params }) => Effect.succeed("another " + params.id),
              view: (page, ui) => ui.el("h1", {}, page.data),
            }),
          ],
        }),
      ],
    })
    expect(await running.replace(loaderChanged)).toBe("reload")
    expect(await running.replace({ app: "not one" })).toBe("reload")
    expect(document.querySelector("h1")?.textContent).toBe("One note 7")
  } finally {
    await running.dispose()
  }
})

it("keeps the latest load's views when an older load's views come in after them", async () => {
  /** A load whose page's view comes from a module that arrives when `arrived` does. */
  const lazyLoad = (title: string, arrived: Promise<void>) => {
    const note = Page.define({
      path: "/notes/:id",
      params: { id: Schema.String },
      load: ({ params }) => Effect.succeed("note " + params.id),
      view: Page.lazy(() =>
        arrived.then(
          () => (page: { readonly data: string }, ui: Page.TemplateUI) => ui.el("h1", {}, title + " " + page.data),
        ),
      ),
    })
    return App.define({ pages: [App.layout({ path: "/", view: (_, ui) => ui.outlet(), pages: [note] })] })
  }
  document.body.innerHTML = '<div id="view"></div>'
  const running = await start(lazyLoad("One", Promise.resolve()), {
    root: "#view",
    navigation: Navigation.layerMemory("https://app.test/notes/7"),
  })
  try {
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("One note 7")
    const { promise: older, resolve: olderArrives } = Promise.withResolvers<void>()
    const first = running.replace(lazyLoad("Two", older))
    const second = running.replace(lazyLoad("Three", Promise.resolve()))
    expect(await second).toBe("redrawn")
    expect(document.querySelector("h1")?.textContent).toBe("Three note 7")
    olderArrives()
    expect(await first).toBe("superseded")
    expect(document.querySelector("h1")?.textContent).toBe("Three note 7")
  } finally {
    await running.dispose()
  }
})
