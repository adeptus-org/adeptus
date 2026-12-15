// Chromium keeps the navigate event of a navigation whose precommit handler rejects, or
// that another interrupts, with the handlers it was given (see the changelog's known
// issues). What the router gave those handlers must not keep the navigation's request,
// its source element or its decision with them: they let go of it all once the event
// is handled. The browser here keeps every event and handler, as the worst case.
import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { Effect, Layer } from "effect"
import { afterEach, expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

setFlagsFromString("--expose-gc")
const gc: () => void = runInNewContext("gc")

const globals = globalThis as Record<string, unknown>
afterEach(() => {
  delete globals.window
  delete globals.HTMLElement
})

interface Intercepted {
  readonly precommitHandler?: (controller: unknown) => Promise<void>
  readonly handler?: () => Promise<void>
}

/** A browser that keeps every navigate event and what it was given to intercept it. */
const browser = () => {
  const kept: Array<{
    readonly event: { sourceElement: unknown }
    readonly given: Intercepted
    readonly abort: () => void
  }> = []
  const entry = {
    url: "https://app.test/",
    key: "k0",
    index: 0,
    getState: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }
  const listeners: Array<(event: unknown) => void> = []
  globals.HTMLElement = class {}
  globals.window = {
    navigation: {
      get currentEntry() {
        return entry
      },
      entries: () => [entry],
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        if (type === "navigate") listeners.push(listener)
      },
      removeEventListener: () => undefined,
      updateCurrentEntry: () => undefined,
    },
    NavigationPrecommitController: class {},
    scrollX: 0,
    scrollY: 0,
    scrollTo: () => undefined,
    document: { querySelectorAll: () => [] },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }
  /** A link is pressed: its event is dispatched, and its handlers wait for `decide` or `handle`. */
  const press = (href: string, sourceElement: unknown) => {
    const controller = new AbortController()
    const event = {
      canIntercept: true,
      downloadRequest: null,
      hashChange: false,
      formData: null,
      cancelable: true,
      defaultPrevented: false,
      destination: { url: new URL(href, entry.url).href, key: "k1", sameDocument: true, getState: () => undefined },
      info: undefined,
      navigationType: "push",
      sourceElement,
      hasUAVisualTransition: false,
      signal: controller.signal,
      intercept: (given: Intercepted) => void kept.push({ event, given, abort: () => controller.abort() }),
      scroll: () => undefined,
      preventDefault: () => undefined,
    }
    for (const listener of listeners) listener(event)
  }
  const last = () => kept[kept.length - 1] ?? expect.unreachable("Expected an intercepted navigation")
  /** Runs the precommit handler of the last event. */
  const decide = async () => {
    await last().given.precommitHandler?.({ redirect: () => undefined })
  }
  /** Runs the handlers of the last event, precommit first. */
  const handle = async () => {
    await decide()
    await last().given.handler?.()
  }
  /** Lets go of every event's own reference to its source element: the browser's own. */
  const forget = () => {
    for (const { event } of kept) event.sourceElement = null
  }
  return { press, decide, handle, abort: () => last().abort(), forget, kept }
}

/** Whether nothing keeps the target any more, once garbage is collected. */
const collected = (ref: WeakRef<object>) =>
  Effect.promise(async () => {
    for (let round = 0; round < 5 && ref.deref() !== undefined; round++) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      gc()
    }
    return ref.deref() === undefined
  })

const home = Route.define({ id: "home", load: () => Effect.succeed(0) })
const notes = Route.define({ id: "notes", load: () => Effect.succeed("notes") })
const closed = Route.define({ id: "closed", load: () => Effect.fail("closed") })
const routes = Route.tree([
  { path: "/", route: home },
  { path: "/notes", route: notes },
  { path: "/closed", route: closed },
])

it("native: a handled event's handlers let go of its request, its source element and its decision", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const page = browser()
      const router = yield* Router.make({ routes }).pipe(Effect.provide(Navigation.layerBrowser("native")))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      // Made in a frame of its own, so that only the event and what holds it reach the link.
      const link = yield* Effect.sync(() => {
        const element = { getAttribute: () => null }
        page.press("/notes", element)
        return new WeakRef(element)
      })
      yield* Effect.promise(page.handle)
      expect(router.snapshot().screen.href).toBe("/notes")
      // The browser keeps the event and its handlers. The event's own reference to the
      // link is the browser's; any other is the router's.
      page.forget()
      expect(yield* collected(link)).toBe(true)
      expect(page.kept).toHaveLength(1)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))

it("native: a refused event's handlers let go of it, though the browser keeps it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const page = browser()
      const router = yield* Router.make({ routes }).pipe(Effect.provide(Navigation.layerBrowser("native")))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const link = yield* Effect.sync(() => {
        const element = { getAttribute: () => null }
        page.press("/closed", element)
        return new WeakRef(element)
      })
      // The load fails at its origin: the precommit handler rejects, which cancels the
      // navigation. Chromium then keeps the event and its handlers for good.
      yield* Effect.promise(() => expect(page.decide()).rejects.toMatchObject({ name: "AbortError" }))
      expect(router.snapshot().origin?.phase).toBe("failed")
      // The link is marked failed until the next navigation, which the router keeps it for.
      page.press("/notes", { getAttribute: () => null })
      yield* Effect.promise(page.handle)
      expect(router.snapshot().screen.href).toBe("/notes")
      expect(router.snapshot().origin).toBeNull()
      page.forget()
      expect(yield* collected(link)).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))

it("native: an event aborted after its decision lets go of it without drawing it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const page = browser()
      const router = yield* Router.make({ routes }).pipe(Effect.provide(Navigation.layerBrowser("native")))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const link = yield* Effect.sync(() => {
        const element = { getAttribute: () => null }
        page.press("/notes", element)
        return new WeakRef(element)
      })
      yield* Effect.promise(page.decide)
      // Another navigation, or Stop, aborts it before the browser commits it.
      page.abort()
      yield* Effect.promise(() => expect.poll(() => router.snapshot().pending).toBeNull())
      expect(router.snapshot().screen.href).toBe("/")
      page.forget()
      expect(yield* collected(link)).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))
