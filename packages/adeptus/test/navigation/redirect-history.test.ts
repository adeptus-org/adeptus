// A redirect is carried out by the history that holds the navigation. The browser's
// own deferred commit takes the navigation it holds on to the target (the precommit
// controller's `redirect`); the emulated one, which cancelled the event and holds
// nothing of the browser's, decides the target where the first decision ended. Neither
// cancels a navigation and makes another: one press is one navigation of the browser's.
import { Context, Effect, Fiber, Layer } from "effect"
import { afterEach, expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const globals = globalThis as Record<string, unknown>
afterEach(() => {
  delete globals.window
  delete globals.HTMLElement
})

interface Intercepted {
  readonly precommitHandler?: (controller: { redirect: (url: string) => void }) => Promise<void>
  readonly handler?: () => Promise<void>
}

/** As much of a browser's Navigation API as a navigation that redirects touches. */
const browser = (redirects: "allowed" | "refused" = "allowed") => {
  const listeners: Array<(event: unknown) => void> = []
  /** Every navigation the page asked the browser for. */
  const navigated: Array<{ readonly url: string; readonly history: string | undefined }> = []
  const prevented: Array<string> = []
  const intercepted: Array<Intercepted> = []
  /** Where the browser was told to take the navigation it held. */
  const redirected: Array<string> = []
  const entry = {
    url: "https://app.test/",
    key: "k0",
    index: 0,
    getState: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }
  const pathOf = (url: string) => new URL(url, entry.url).pathname
  const controller = {
    redirect: (url: string) => {
      if (redirects === "refused") throw new DOMException("The navigation cannot be redirected", "InvalidStateError")
      redirected.push(pathOf(url))
    },
  }
  const dispatch = (url: string, info: unknown, navigationType: string, sourceElement: unknown) => {
    const event = {
      canIntercept: true,
      downloadRequest: null,
      hashChange: false,
      formData: null,
      cancelable: true,
      defaultPrevented: false,
      destination: { url: new URL(url, entry.url).href, key: "k1", sameDocument: true, getState: () => undefined },
      info,
      navigationType,
      sourceElement,
      hasUAVisualTransition: false,
      signal: new AbortController().signal,
      intercept: (given: Intercepted) => {
        intercepted.push(given)
      },
      scroll: () => undefined,
      preventDefault: () => {
        prevented.push(pathOf(url))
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
      navigated.push({ url: pathOf(url), history: options.history })
      dispatch(url, options.info, options.history === "replace" ? "replace" : "push", null)
      return { committed: Promise.resolve(), finished: Promise.resolve() }
    },
  }
  globals.HTMLElement = class {}
  globals.window = {
    navigation,
    NavigationPrecommitController: class {},
    scrollX: 0,
    scrollY: 0,
    scrollTo: () => undefined,
    document: { querySelectorAll: () => [] },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }
  /** A link of the page is pressed: the browser's own navigation, not one the page asked for. */
  const press = (href: string, link: object) => dispatch(href, undefined, "push", link)
  return { press, navigated, prevented, intercepted, redirected, controller }
}

class Member extends Context.Service<Member, { readonly name: string }>()("test/redirect-history/Member") {}

/** An account behind a guard that leads to the sign-in. */
const app = () => {
  const loads: Array<string> = []
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  const login = Route.define({ id: "login", load: () => Effect.sync(() => (loads.push("login"), "login")) })
  const account = Route.define({
    id: "account",
    guard: () => Route.redirect("/login"),
    provides: Layer.succeed(Member, { name: "none" }),
    load: () => Effect.sync(() => (loads.push("account"), "account")),
  })
  return {
    loads,
    routes: Route.tree([
      { path: "/", route: home },
      { path: "/login", route: login },
      { path: "/account", route: account },
    ]),
  }
}

const scoped = <A>(body: Effect.Effect<A, unknown, never>) => Effect.runPromise(body)
const platform = Layer.merge(layerMemory, headless)

it("native: the navigation held goes on to the target, and the browser is asked for no other", () =>
  scoped(
    Effect.gen(function* () {
      const page = browser()
      const made = app()
      const router = yield* Router.make({ routes: made.routes }).pipe(Effect.provide(Navigation.layerBrowser("native")))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const link = { getAttribute: () => null }
      page.press("/account", link)
      expect(page.intercepted.length).toBe(1)
      const held = page.intercepted[0]!
      // The precommit handler decides the account, meets its guard, takes the navigation
      // on to the sign-in and decides that: it resolves once the sign-in is to be drawn.
      yield* Effect.promise(() => held.precommitHandler!(page.controller))
      expect(page.redirected).toEqual(["/login"])
      // One navigation of the browser's: none was cancelled, none was made anew.
      expect(page.navigated).toEqual([])
      expect(page.prevented).toEqual([])
      expect(made.loads).toEqual(["login"])
      yield* Effect.promise(() => held.handler!())
      yield* Effect.promise(() =>
        expect.poll(() => router.snapshot().screen).toMatchObject({ _tag: "Ready", routeId: "login", href: "/login" }),
      )
      expect(router.snapshot().pending).toBeNull()
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))

it("native: whoever asked with router.navigate is told once, of the target", () =>
  scoped(
    Effect.gen(function* () {
      const page = browser()
      const made = app()
      const router = yield* Router.make({ routes: made.routes }).pipe(Effect.provide(Navigation.layerBrowser("native")))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const asked = yield* Effect.forkChild(router.navigate("/account"))
      yield* Effect.promise(() => expect.poll(() => page.intercepted.length).toBe(1))
      const held = page.intercepted[0]!
      yield* Effect.promise(() => held.precommitHandler!(page.controller))
      yield* Effect.promise(() => held.handler!())
      expect(yield* Fiber.join(asked)).toEqual({ _tag: "Committed", href: "/login" })
      // The one the page asked for, and no second.
      expect(page.navigated.map((one) => one.url)).toEqual(["/account"])
      expect(page.redirected).toEqual(["/login"])
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))

it("native: a browser that will not take the navigation there has it made anew, as before", () =>
  scoped(
    Effect.gen(function* () {
      const page = browser("refused")
      const made = app()
      const router = yield* Router.make({ routes: made.routes }).pipe(Effect.provide(Navigation.layerBrowser("native")))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      page.press("/account", { getAttribute: () => null })
      // The navigation held is cancelled (its precommit rejects),
      const rejected = yield* Effect.promise(() =>
        page.intercepted[0]!.precommitHandler!(page.controller).then(
          () => false,
          () => true,
        ),
      )
      expect(rejected).toBe(true)
      // and the one to the sign-in is asked of the browser.
      yield* Effect.promise(() => expect.poll(() => page.navigated).toEqual([{ url: "/login", history: "push" }]))
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))

it("emulated: the target is decided where the first decision ended, and the browser is asked once, to commit it", () =>
  scoped(
    Effect.gen(function* () {
      const page = browser()
      const made = app()
      const router = yield* Router.make({ routes: made.routes }).pipe(
        Effect.provide(Navigation.layerBrowser("emulated")),
      )
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      page.press("/account", { getAttribute: () => null })
      // The event is cancelled, as every held navigation is in this mode.
      expect(page.prevented).toEqual(["/account"])
      // One navigation asked of the browser: the sign-in's, already decided. Not one to
      // be cancelled again while it loads, and then a third.
      yield* Effect.promise(() => expect.poll(() => page.navigated).toEqual([{ url: "/login", history: "push" }]))
      expect(page.prevented).toEqual(["/account"])
      expect(made.loads).toEqual(["login"])
      for (const held of page.intercepted) yield* Effect.promise(() => held.handler!())
      yield* Effect.promise(() =>
        expect.poll(() => router.snapshot().screen).toMatchObject({ _tag: "Ready", routeId: "login" }),
      )
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))
