// @vitest-environment happy-dom
// A form posted to a route with an action of its intent is claimed as it is submitted:
// the browser never starts a navigation for it that the router would then cancel
// (which Chromium's automation keeps waiting for, as if it were still under way).
import { Deferred, Effect, Layer, Schema } from "effect"
import type { Window as HappyWindow } from "happy-dom"
import { afterEach, expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const own = window as unknown as Record<string, unknown> // test: the Navigation API is the test's own here

afterEach(() => {
  delete own.navigation
  delete own.NavigationPrecommitController
  document.body.innerHTML = ""
})

/** As much of the Navigation API as the router listens to: every `navigate` event the
 * browser would fire is counted. */
const history = () => {
  const navigated: Array<string> = []
  // happy-dom's own window: its document is at the address the router starts at.
  ;(window as unknown as HappyWindow).happyDOM.setURL("https://app.test/item")
  const entry = {
    url: "https://app.test/item",
    key: "k0",
    id: "e0",
    index: 0,
    getState: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }
  own.navigation = {
    get currentEntry() {
      return entry
    },
    entries: () => [entry],
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    updateCurrentEntry: () => undefined,
    navigate: (url: string) => {
      navigated.push(url)
      return { committed: Promise.resolve(), finished: Promise.resolve() }
    },
  }
  own.NavigationPrecommitController = class {}
  return { navigated }
}

/** Whether each submit was claimed by the time it reached the end of the window's
 * listeners: what the browser would act on. Prevented here so the test's document never
 * leaves. */
const outcomes = () => {
  const claimed: Array<boolean> = []
  const last = (event: Event) => {
    claimed.push(event.defaultPrevented)
    event.preventDefault()
  }
  window.addEventListener("submit", last)
  return { claimed, stop: () => window.removeEventListener("submit", last) }
}

for (const mode of ["native", "emulated"] as const) {
  it(`${mode}: a posted action form runs the action without starting a navigation`, () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const page = history()
        const saved = yield* Deferred.make<string>()
        const item = Route.define({
          id: "item",
          load: () => Effect.succeed("item"),
          actions: ({ action }) => ({
            save: action({
              input: Schema.Struct({ title: Schema.String }),
              run: ({ input }) => Deferred.succeed(saved, input.title),
            }),
          }),
        })
        const router = yield* Router.make({ routes: Route.tree([{ path: "/item", route: item }]) }).pipe(
          Effect.provide(Navigation.layerBrowser(mode)),
        )
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
        const { claimed, stop } = outcomes()
        document.body.innerHTML = `
        <form id="save" method="post" action="/item"><input name="title" value="Hello"><button name="intent" value="save">Save</button></form>
        <form id="other" method="post" action="/item"><button name="intent" value="unknown">Other</button></form>
        <form id="away" method="post" action="/item" target="_blank"><button name="intent" value="save">Away</button></form>
        <form id="get" action="/item"><button name="intent" value="save">Get</button></form>`
        const submit = (id: string) => {
          const form = document.getElementById(id) as HTMLFormElement // test: the forms above
          form.requestSubmit(form.querySelector("button"))
        }
        submit("save")
        expect(yield* Deferred.await(saved)).toBe("Hello")
        // An intent no route acts on, a form aimed elsewhere and a GET are the browser's.
        submit("other")
        submit("away")
        submit("get")
        stop()
        expect(claimed).toEqual([true, false, false, false])
        expect(page.navigated).toEqual([])
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
    ))
}
