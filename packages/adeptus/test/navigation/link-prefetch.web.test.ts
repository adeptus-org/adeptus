// @vitest-environment happy-dom
// Links warm their destination (`router.preload`) as their prefetch mode says: as the
// pointer rests on them, or once on screen; a pointer passing over warms nothing.
import { Effect, Schema } from "effect"
import { afterEach, expect, it } from "vitest"
import * as Navigation from "../../src/navigation"
import { App, Page, start } from "../../src/web"

const setup = (links: ReadonlyArray<readonly [string, Record<string, string>]>) => {
  const loaded: Array<string> = []
  const home = Page.define({
    path: "/",
    view: (_, ui) => ui.el("nav", {}, ...links.map(([href, attributes]) => ui.el("a", { href, ...attributes }, href))),
  })
  const item = Page.define({
    path: "/items/:id",
    params: { id: Schema.String },
    load: {
      success: Schema.String,
      staleTime: "1 minute",
      run: ({ params }) => Effect.sync(() => (loaded.push(params.id), "Item " + params.id)),
    },
    view: (page, ui) => ui.el("h1", {}, page.data),
  })
  return { loaded, app: App.define({ pages: [home, item] }) }
}

const linkTo = (href: string) => {
  const link = document.querySelector(`a[href="${href}"]`)
  if (link === null) throw new Error(`no link to ${href}`)
  return link
}
const wait = (millis: number) => new Promise((resolve) => setTimeout(resolve, millis))

afterEach(() => document.body.replaceChildren())

it("intent: the pointer resting on a link warms its destination, and a click draws it from the store", async () => {
  const { loaded, app } = setup([
    ["/items/1", {}],
    ["/items/2", {}],
    ["/items/3", { "data-router-prefetch": "none" }],
  ])
  document.body.innerHTML = '<div id="view"></div>'
  const running = await start(app, {
    root: "#view",
    prefetch: "intent",
    navigation: Navigation.layerMemory("https://example.org/"),
  })
  try {
    await expect.poll(() => document.querySelectorAll("a").length).toBe(3)
    // Passing over: left before it rests there.
    linkTo("/items/2").dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))
    linkTo("/items/2").dispatchEvent(new PointerEvent("pointerout", { bubbles: true }))
    // Resting on one; another that says it is never warmed.
    linkTo("/items/1").dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))
    linkTo("/items/3").dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))
    await expect.poll(() => loaded).toEqual(["1"])
    await wait(100)
    expect(loaded).toEqual(["1"])
    await running.navigate("/items/1")
    expect(document.querySelector("h1")?.textContent).toBe("Item 1")
    expect(loaded).toEqual(["1"])
  } finally {
    await running.dispose()
  }
})

it("viewport: a link marked so warms its destination once it is on screen", async () => {
  const observed: Array<{ readonly callback: IntersectionObserverCallback; readonly targets: Array<Element> }> = []
  const original = window.IntersectionObserver
  window.IntersectionObserver = class {
    readonly targets: Array<Element> = []
    constructor(callback: IntersectionObserverCallback) {
      observed.push({ callback, targets: this.targets })
    }
    observe(target: Element) {
      this.targets.push(target)
    }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver
  const { loaded, app } = setup([
    ["/items/4", { "data-router-prefetch": "viewport" }],
    ["/items/5", {}],
  ])
  document.body.innerHTML = '<div id="view"></div>'
  const running = await start(app, { root: "#view", navigation: Navigation.layerMemory("https://example.org/") })
  try {
    await expect.poll(() => observed.flatMap((one) => one.targets).length).toBe(1)
    for (const { callback, targets } of observed) {
      callback(
        targets.map((target) => ({ isIntersecting: true, target }) as unknown as IntersectionObserverEntry),
        {} as IntersectionObserver,
      )
    }
    await expect.poll(() => loaded).toEqual(["4"])
  } finally {
    await running.dispose()
    window.IntersectionObserver = original
  }
})
