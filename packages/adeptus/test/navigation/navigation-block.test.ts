// A blocker refuses the navigations it says to, for as long as the scope that holds it
// lasts: in memory, and over the browser's Navigation API in both commit modes, where
// it also asks the browser to confirm before the page is left.
import { Effect, Exit, Layer, Scope } from "effect"
import { afterEach, expect, it } from "vitest"
import { Route, Router } from "../../src"
import type { Blocker, NavigationAttempt } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const home = Route.define({ id: "home", load: () => Effect.succeed(0) })
const edit = Route.define({ id: "edit", load: () => Effect.succeed(1) })
const other = Route.define({ id: "other", load: () => Effect.succeed(2) })
const old = Route.define({ id: "old", guard: () => Route.redirect("/other"), load: () => Effect.succeed(3) })
const routes = Route.tree([
  { path: "/", route: home },
  { path: "/edit", route: edit },
  { path: "/other", route: other },
  { path: "/old", route: old },
])

/** What a blocker was asked, as `kind href` (`unload` for leaving the page). */
const asked =
  (seen: Array<string>, refuses: (attempt: NavigationAttempt) => boolean): Blocker =>
  (attempt) => {
    seen.push(
      attempt._tag === "Navigate"
        ? `${attempt.kind} ${attempt.url.pathname}${attempt.document ? " document" : ""}`
        : "unload",
    )
    return refuses(attempt)
  }

it("memory: a blocker refuses navigate, Back and reload while its scope lasts, and nothing after", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const memory = yield* Navigation.makeMemory("https://app.test/")
      const router = yield* Router.make({ routes }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
      yield* router.firstScreen
      yield* router.navigate("/edit")
      const seen: Array<string> = []
      const held = yield* Scope.make()
      yield* Scope.provide(router.block(asked(seen, () => true)), held)

      const refused = yield* Effect.flip(router.navigate("/other"))
      expect(refused).toMatchObject({ _tag: "NavigationAborted", href: "/other", reason: "blocked" })
      expect(refused.message).toContain("refused by a blocker")
      expect(yield* Effect.flip(router.navigate("https://elsewhere.test/"))).toMatchObject({ reason: "blocked" })
      yield* router.back
      yield* router.reload
      expect(memory.entries()).toEqual(["/", "/edit"])
      expect(memory.index()).toBe(1)
      expect(router.snapshot().screen.href).toBe("/edit")
      expect(seen).toEqual(["push /other", "push / document", "traverse /", "reload /edit"])
      // A fragment of the page is never asked.
      yield* router.navigate("/edit#notes")
      expect(seen).toHaveLength(4)

      yield* Scope.close(held, Exit.void)
      expect(yield* router.navigate("/other")).toEqual({ _tag: "Committed", href: "/other" })
      expect(seen).toHaveLength(4)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))

it("memory: a redirect of a navigation let through is never asked, and a blocker that throws refuses", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const memory = yield* Navigation.makeMemory("https://app.test/")
      const router = yield* Router.make({ routes }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
      yield* router.firstScreen
      const seen: Array<string> = []
      yield* router.block(asked(seen, (attempt) => attempt._tag === "Navigate" && attempt.url.pathname === "/other"))
      expect(yield* router.navigate("/old")).toEqual({ _tag: "Committed", href: "/other" })
      expect(seen).toEqual(["push /old"])
      yield* router.block(() => {
        throw new Error("broken")
      })
      expect(yield* Effect.flip(router.navigate("/"))).toMatchObject({ reason: "blocked" })
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))

// The browser ------------------------------------------------------------------

const globals = globalThis as Record<string, unknown>
afterEach(() => {
  delete globals.window
  delete globals.HTMLElement
})

interface Dispatched {
  readonly navigationType?: string
  readonly cancelable?: boolean
  readonly info?: unknown
}

/** As much of a browser's Navigation API and window as a pressed link and a closing
 * tab touch. */
const browser = () => {
  const listeners: Array<(event: unknown) => void> = []
  const prevented: Array<string> = []
  const handlers: Array<() => Promise<void>> = []
  const entry = {
    url: "https://app.test/",
    key: "k0",
    id: "e0",
    index: 0,
    getState: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }
  const dispatch = (url: string, more: Dispatched = {}) => {
    const event = {
      canIntercept: true,
      downloadRequest: null,
      hashChange: false,
      formData: null,
      cancelable: more.cancelable ?? true,
      defaultPrevented: false,
      destination: { url: new URL(url, entry.url).href, key: "k1", sameDocument: true, getState: () => undefined },
      info: more.info,
      navigationType: more.navigationType ?? "push",
      sourceElement: null,
      hasUAVisualTransition: false,
      signal: new AbortController().signal,
      intercept: (given: { handler?: () => Promise<void>; precommitHandler?: () => Promise<void> }) => {
        for (const handler of [given.precommitHandler, given.handler]) if (handler) handlers.push(handler)
      },
      scroll: () => undefined,
      preventDefault: () => {
        prevented.push(url)
      },
    }
    for (const listener of listeners) listener(event)
  }
  const navigation = {
    get currentEntry() {
      return entry
    },
    entries: () => [entry],
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === "navigate") listeners.push(listener)
    },
    removeEventListener: () => undefined,
    updateCurrentEntry: () => undefined,
    navigate: (url: string, options: { info?: unknown; history?: string }) => {
      dispatch(url, { info: options.info, navigationType: options.history === "replace" ? "replace" : "push" })
      return { committed: Promise.resolve(), finished: Promise.resolve() }
    },
  }
  globals.HTMLElement = class {}
  const windowListeners = new Map<string, Set<(event: unknown) => void>>()
  globals.window = {
    navigation,
    NavigationPrecommitController: class {},
    scrollX: 0,
    scrollY: 0,
    scrollTo: () => undefined,
    document: { querySelectorAll: () => [], baseURI: "https://app.test/" },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      windowListeners.set(type, (windowListeners.get(type) ?? new Set()).add(listener))
    },
    removeEventListener: (type: string, listener: (event: unknown) => void) => {
      windowListeners.get(type)?.delete(listener)
    },
  }
  /** The tab is about to close: whether the page asked the browser to confirm. */
  const unload = () => {
    let confirm = false
    // One event, handed to every listener, as a browser does.
    const event = {
      preventDefault: () => {
        confirm = true
      },
    }
    for (const listener of windowListeners.get("beforeunload") ?? []) listener(event)
    return confirm
  }
  const unloadListeners = () => windowListeners.get("beforeunload")?.size ?? 0
  /** The reader presses a link to `href`: its click, before any navigation. With
   * `cancelled`, a listener after the router's cancels the click. */
  const press = (href: string, cancelled = false) => {
    const link = {
      nodeType: 1,
      localName: "a",
      hasAttribute: (name: string) => name === "href",
      getAttribute: (name: string) => (name === "href" ? href : null),
    }
    const click = {
      defaultPrevented: false,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      composedPath: () => [link],
    }
    for (const listener of windowListeners.get("click") ?? []) listener(click)
    if (cancelled) click.defaultPrevented = true
  }
  return { dispatch, prevented, handlers, unload, unloadListeners, press }
}

for (const mode of ["native", "emulated"] as const) {
  it(`${mode}: a refused link or Back never starts, and leaving the page asks the browser to confirm`, () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const page = browser()
        const router = yield* Router.make({ routes }).pipe(Effect.provide(Navigation.layerBrowser(mode)))
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
        const seen: Array<string> = []
        let dirty = true
        const held = yield* Scope.make()
        yield* Scope.provide(router.block(asked(seen, () => dirty)), held)
        expect(page.unloadListeners()).toBe(1)

        page.dispatch("/edit")
        page.dispatch("/", { navigationType: "traverse" })
        page.dispatch("https://elsewhere.test/")
        expect(page.prevented).toEqual(["/edit", "/", "https://elsewhere.test/"])
        expect(page.handlers).toEqual([])
        expect(page.unload()).toBe(true)
        // A Back the browser does not let the page cancel goes on; nothing asks it.
        page.dispatch("/other", { navigationType: "traverse", cancelable: false })
        expect(page.prevented).toHaveLength(3)
        expect(seen).toEqual(["push /edit", "traverse /", "push / document", "unload"])
        const refused = yield* Effect.flip(router.navigate("/edit"))
        expect(refused).toMatchObject({ _tag: "NavigationAborted", reason: "blocked" })

        // The blocker says yes: the same link is taken (held as its mode holds it).
        dirty = false
        expect(page.unload()).toBe(false)
        page.dispatch("/edit")
        yield* Effect.promise(() => expect.poll(() => page.handlers.length).toBeGreaterThan(0))
        expect(seen).toEqual([
          "push /edit",
          "traverse /",
          "push / document",
          "unload",
          "push /edit",
          "unload",
          "push /edit",
        ])

        // Let go of: nothing is asked, and the page leaves without a word.
        yield* Scope.close(held, Exit.void)
        expect(page.unloadListeners()).toBe(0)
        dirty = true
        page.dispatch("/other")
        expect(seen).toHaveLength(7)
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
    ))
}

// WebKit asks `beforeunload` before the navigate event of a pressed link: the blockers
// are asked where the link goes by that event, not as the document being left, so the
// browser puts no prompt of its own in front of the reader.
it("a link pressed to the router's address is asked where it goes, even when the browser asks beforeunload first", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const page = browser()
      const router = yield* Router.make({ routes }).pipe(Effect.provide(Navigation.layerBrowser("native")))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const seen: Array<string> = []
      yield* router.block(asked(seen, () => true))
      page.press("/edit")
      expect(page.unload()).toBe(false)
      page.dispatch("/edit")
      expect(page.prevented).toEqual(["/edit"])
      expect(seen).toEqual(["push /edit"])
      // The reader closing the tab afterwards is still asked about.
      expect(page.unload()).toBe(true)
      // A link elsewhere leaves the document: asked as that.
      page.press("https://elsewhere.test/")
      expect(page.unload()).toBe(true)
      expect(seen).toEqual(["push /edit", "unload", "unload"])
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))

// Two blockers each listen to beforeunload: both are told the same of one event, so the
// second is not asked as the document being left once the first took the link.
it("tells every blocker the same of one beforeunload after a pressed link", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const page = browser()
      const router = yield* Router.make({ routes }).pipe(Effect.provide(Navigation.layerBrowser("native")))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const seen: Array<string> = []
      yield* router.block(asked(seen, () => true))
      yield* router.block(asked(seen, () => true))
      expect(page.unloadListeners()).toBe(2)
      page.press("/edit")
      expect(page.unload()).toBe(false)
      expect(seen).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))

// A click another listener cancels after the router's starts no navigation: the reader
// closing the tab within the second is asked about leaving, and unsaved work is kept.
it("asks about leaving after a pressed link another listener cancelled", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const page = browser()
      const router = yield* Router.make({ routes }).pipe(Effect.provide(Navigation.layerBrowser("native")))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const seen: Array<string> = []
      yield* router.block(asked(seen, () => true))
      page.press("/edit", true)
      expect(page.unload()).toBe(true)
      expect(seen).toEqual(["unload"])
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))
