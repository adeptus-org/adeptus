// A link marked `data-router-history="replace"` takes its entry's place. The browser's
// own navigation for a pressed link is a push, whose kind nothing can change: the
// router cancels it and, once it has decided, makes it again as a replace.
import { Effect, Layer } from "effect"
import { afterEach, expect, it } from "@effect/vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const globals = globalThis as Record<string, unknown>
afterEach(() => {
  delete globals.window
  delete globals.HTMLElement
})

interface Navigated {
  readonly url: string
  readonly history: string | undefined
}

/** As much of a browser's Navigation API as a pressed link touches. */
const browser = () => {
  const listeners: Array<(event: unknown) => void> = []
  const navigated: Array<Navigated> = []
  const prevented: Array<string> = []
  const handlers: Array<() => Promise<void>> = []
  const entry = {
    url: "https://app.test/",
    key: "k0",
    index: 0,
    getState: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }
  const dispatch = (
    url: string,
    more: {
      readonly info?: unknown
      readonly sourceElement?: unknown
      readonly navigationType?: string
      readonly sameDocument?: boolean
    },
  ) => {
    const event = {
      canIntercept: true,
      downloadRequest: null,
      hashChange: false,
      formData: null,
      cancelable: true,
      defaultPrevented: false,
      destination: {
        url: new URL(url, entry.url).href,
        key: "k1",
        sameDocument: more.sameDocument ?? false,
        getState: () => undefined,
      },
      info: more.info,
      navigationType: more.navigationType ?? "push",
      sourceElement: "sourceElement" in more ? more.sourceElement : null,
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
      navigated.push({
        url: new URL(url, entry.url).pathname + new URL(url, entry.url).search,
        history: options.history,
      })
      dispatch(url, { info: options.info, navigationType: options.history === "replace" ? "replace" : "push" })
      return { committed: Promise.resolve(), finished: Promise.resolve() }
    },
  }
  globals.HTMLElement = class {}
  const keys: Array<(event: unknown) => void> = []
  globals.window = {
    navigation,
    NavigationPrecommitController: class {},
    scrollX: 0,
    scrollY: 0,
    scrollTo: () => undefined,
    document: { querySelectorAll: () => [] },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === "keydown") keys.push(listener)
    },
    removeEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === "keydown") keys.splice(keys.indexOf(listener), 1)
    },
  }
  /** A key is pressed in the page. */
  const key = (name: string) => {
    for (const listener of [...keys]) listener({ key: name, defaultPrevented: false })
  }
  /** A link of the page is pressed. */
  const press = (href: string, attributes: Record<string, string>) =>
    dispatch(href, { sourceElement: { getAttribute: (name: string) => attributes[name] ?? null } })
  return { press, dispatch, key, navigated, prevented, handlers }
}

const home = Route.define({ id: "home", load: () => Effect.succeed(0) })
const sizes = Route.define({ id: "sizes", load: () => Effect.succeed(1) })
const routes = Route.tree([
  { path: "/", route: home },
  { path: "/sizes", route: sizes },
])

for (const mode of ["native", "emulated"] as const) {
  it.live(`${mode}: a pressed link marked to replace is cancelled, and made again as a replace once decided`, () =>
    Effect.gen(function* () {
      const page = browser()
      const router = yield* Router.make({ routes }).pipe(Effect.provide(Navigation.layerBrowser(mode)))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      page.press("/sizes?size=m", { "data-router-history": "replace" })
      // The browser's push never goes on.
      expect(page.prevented).toEqual(["/sizes?size=m"])
      yield* Effect.promise(() =>
        expect.poll(() => page.navigated).toEqual([{ url: "/sizes?size=m", history: "replace" }]),
      )
      // The replace carries what was decided: its handler draws the screen.
      for (const handler of page.handlers) yield* Effect.promise(handler)
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen.href).toBe("/sizes?size=m"))
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  )
}

it.live("a pressed link that is not marked goes on as the browser's own push", () =>
  Effect.gen(function* () {
    const page = browser()
    const router = yield* Router.make({ routes }).pipe(Effect.provide(Navigation.layerBrowser("native")))
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    page.press("/sizes", {})
    yield* Effect.promise(() => expect.poll(() => page.handlers.length).toBeGreaterThan(0))
    expect(page.prevented).toEqual([])
    expect(page.navigated).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
)

const slow = Route.define({ id: "slow", load: () => Effect.as(Effect.sleep("200 millis"), 2) })
const slowRoutes = Route.tree([
  { path: "/", route: home },
  { path: "/slow", route: slow },
])

it.live("emulated: Escape stops a navigation still being decided, and the URL stays", () =>
  Effect.gen(function* () {
    const page = browser()
    const router = yield* Router.make({ routes: slowRoutes }).pipe(Effect.provide(Navigation.layerBrowser("emulated")))
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    page.press("/slow", {})
    expect(page.prevented).toEqual(["/slow"])
    yield* Effect.sleep("20 millis")
    page.key("Escape")
    yield* Effect.sleep("400 millis")
    expect(page.navigated).toEqual([])
    expect(router.snapshot().screen.href).toBe("/")
    expect(router.snapshot().pending).toBeNull()
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
)

for (const mode of ["native", "emulated"] as const) {
  it.live(`${mode}: a document a script asks the browser for is left to it, and nothing else is`, () =>
    Effect.gen(function* () {
      const page = browser()
      const router = yield* Router.make({ routes }).pipe(Effect.provide(Navigation.layerBrowser(mode)))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const taken = (...event: Parameters<typeof page.dispatch>) => {
        const before = page.handlers.length + page.prevented.length
        page.dispatch(...event)
        return page.handlers.length + page.prevented.length > before
      }
      // location.assign, location.replace and location.reload.
      for (const navigationType of ["push", "replace", "reload"])
        expect(taken("/sizes", { navigationType })).toBe(false)
      // history.pushState, info of the app's own, and a browser that does not tell what started it.
      expect(taken("/sizes", { sameDocument: true })).toBe(true)
      expect(taken("/sizes", { info: "mine" })).toBe(true)
      expect(taken("/sizes", { sourceElement: undefined })).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  )
}
