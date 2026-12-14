// Back and Forward between fragments of one address are the browser's own: the page on
// display stays the same screen, and the browser puts its scroll back.
import { Effect, Layer } from "effect"
import { afterEach, expect, it } from "vitest"
import { Route, Router } from "../src"
import { Navigation } from "../src/advanced"
import { layerMemory } from "./support/defaults"
import { headless } from "./support/headless"

const long = Route.define({ id: "long", load: () => Effect.succeed("long") })
const other = Route.define({ id: "other", load: () => Effect.succeed("other") })
const routes = Route.tree([{ path: "/long", route: long }, { path: "/other", route: other }])

it("memory: Back to another fragment of the same address keeps the screen", () =>
  Effect.runPromise(Effect.gen(function*() {
    const memory = yield* Navigation.makeMemory("https://app.test/long")
    const router = yield* Router.make({ routes }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    const shown = router.snapshot().screen.screenId
    yield* router.navigate("/long#s7")
    expect(memory.entries()).toEqual(["/long", "/long#s7"])
    yield* router.back
    yield* Effect.sleep("10 millis")
    expect(memory.backend.currentUrl().href).toBe("https://app.test/long")
    expect(router.snapshot().screen.screenId).toBe(shown)
    yield* router.forward
    yield* Effect.sleep("10 millis")
    expect(memory.backend.currentUrl().hash).toBe("#s7")
    expect(router.snapshot().screen.screenId).toBe(shown)
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless)))))

const globals = globalThis as Record<string, unknown>
afterEach(() => {
  delete globals.window
  delete globals.HTMLElement
})

/** As much of a browser's Navigation API as a traversal touches. */
const browser = (at: string) => {
  const listeners: Array<(event: unknown) => void> = []
  const intercepted: Array<string> = []
  const entry = { url: at, key: "k1", index: 1, getState: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined }
  const traverse = (url: string) => {
    const event = {
      canIntercept: true, downloadRequest: null, hashChange: true, formData: null, cancelable: false, defaultPrevented: false,
      destination: { url, key: "k0", sameDocument: true, getState: () => undefined },
      info: undefined, navigationType: "traverse", sourceElement: null,
      hasUAVisualTransition: false, signal: new AbortController().signal,
      intercept: () => { intercepted.push(url) },
      scroll: () => undefined,
      preventDefault: () => undefined,
    }
    for (const listener of listeners) listener(event)
  }
  const navigation = {
    get currentEntry() { return entry },
    entries: () => [entry],
    addEventListener: (type: string, listener: (event: unknown) => void) => { if (type === "navigate") listeners.push(listener) },
    removeEventListener: () => undefined,
    updateCurrentEntry: () => undefined,
  }
  globals.HTMLElement = class {}
  globals.window = { navigation, NavigationPrecommitController: class {}, scrollX: 0, scrollY: 0, scrollTo: () => undefined, document: { querySelectorAll: () => [] }, addEventListener: () => undefined, removeEventListener: () => undefined }
  return { traverse, intercepted }
}

for (const mode of ["native", "emulated"] as const) {
  it(`${mode}: Back to another fragment of the same address is left to the browser`, () =>
    Effect.runPromise(Effect.gen(function*() {
      const page = browser("https://app.test/long#s7")
      const router = yield* Router.make({ routes }).pipe(Effect.provide(Navigation.layerBrowser(mode)))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const shown = router.snapshot().screen.screenId
      page.traverse("https://app.test/long")
      yield* Effect.sleep("10 millis")
      expect(page.intercepted).toEqual([])
      expect(router.snapshot().screen.screenId).toBe(shown)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless)))))
}
