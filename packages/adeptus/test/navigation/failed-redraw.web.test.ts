// @vitest-environment happy-dom
// What is on screen and can no longer be drawn is its page's failure, as when a navigation
// to it throws: the old picture does not stay as if it were true.
import { Context, Effect, Layer, Logger, Match, Schema, SubscriptionRef } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { Store } from "../../src/advanced"
import { LoadDefect } from "../../src/core/errors"
import * as Navigation from "../../src/navigation"
import { App, Page, start } from "../../src/web"

const thrown = new Error("cannot draw 2")
const draw = (value: number) => {
  if (value === 2) throw thrown
  return String(value)
}

/** A page at `/` in a layout, with every part that can fail by itself, and a page beside it. */
const mounted = Effect.fnUntraced(function* (
  part: "page component" | "layout component" | "two components" | "error view" | "caught" | "page data" | "resource",
) {
  const held = { value: 1 }
  const released: Array<number> = []
  const count = yield* SubscriptionRef.make(1)
  class Level extends Context.Service<Level, { readonly built: number }>()("test/failed-redraw/Level") {}
  let built = 0
  const level = Layer.effect(
    Level,
    Effect.acquireRelease(
      Effect.sync(() => ({ built: ++built })),
      (one) => Effect.sync(() => void released.push(one.built)),
    ),
  )
  const Value = Query.define(`test/failed-redraw/${part}`, {
    success: Schema.Number,
    staleTime: "1 hour",
    fetch: () => Effect.sync(() => held.value),
  })
  const Live = Page.component({ uses: {}, follows: () => ({ count }) }, (_: {}, _services, ui, now) =>
    ui.el("b", {}, draw(now.count)),
  )
  const Careful = Page.component({ uses: {}, follows: () => ({ count }) }, (_: {}, _services, ui, now) => {
    try {
      return ui.el("b", {}, draw(now.count))
    } catch {
      return ui.el("b", {}, "?")
    }
  })
  const home = Page.define({
    path: "/",
    query: () => Route.query(Value, {}),
    resources: () => ({ value: Route.query(Value, {}) }),
    actions: ({ action }) => ({
      save: action({
        input: Schema.Struct({}),
        run: () => Effect.sync(() => void (held.value = 2)),
      }),
      guess: action({
        input: Schema.Struct({}),
        optimistic: () => 2,
        run: () => Effect.sync(() => void (held.value = 3)),
      }),
    }),
    screens: {
      error: ({ error }, ui) =>
        ui.el("p", {}, `Error ${error._tag} `, ...(part === "error view" ? [Live(ui, {})] : [])),
    },
    view: (page, ui) =>
      ui.el(
        "main",
        {},
        ...Match.value(part).pipe(
          Match.when("page component", () => [Live(ui, {})]),
          Match.when("two components", () => [Live(ui, {}), Live(ui, {})]),
          Match.when("caught", () => [Careful(ui, {})]),
          Match.whenOr("page data", "error view", () => [draw(page.data)]),
          Match.when("resource", () => [
            ui.stream(page.resources.value, {
              loading: () => "Loading",
              ready: draw,
              error: () => "Resource error",
            }),
          ]),
          Match.orElse(() => ["Home"]),
        ),
      ),
  })
  const other = Page.define({ path: "/other", view: (_, ui) => ui.el("p", {}, "Other") })
  const shell = App.layout({
    path: "/",
    provides: level,
    pages: [home, other],
    view: (_, ui) => ui.el("div", {}, "Shell ", ...(part === "layout component" ? [Live(ui, {})] : []), ui.outlet()),
  })
  const logs: Array<string> = []
  const logger = Logger.layer([Logger.make(({ message }) => void logs.push(String(message)))])
  const root = document.createElement("div")
  document.body.append(root)
  yield* Effect.addFinalizer(() => Effect.sync(() => root.remove()))
  const running = yield* Effect.acquireRelease(
    Effect.promise(() =>
      start(App.define({ pages: [shell] }), {
        root,
        provide: logger,
        navigation: Navigation.layerMemory("https://app.test/"),
      }),
    ),
    (one) => Effect.promise(() => one.dispose()),
  )
  yield* Effect.promise(() => running.firstScreen())
  const shown = () => root.textContent
  const shows = (text: string) => Effect.promise(() => expect.poll(shown).toBe(text))
  return {
    held,
    count,
    released,
    home,
    running,
    shown,
    shows,
    logs,
    refresh: Value.refreshAll.pipe(Store.provide(running.router.store)),
  }
})

it.live.each(["page component", "layout component", "two components"] as const)(
  "a %s that throws when its ref changes: the page's error screen takes its place",
  (part) =>
    Effect.gen(function* () {
      const { count, released, running, shown, shows } = yield* mounted(part)
      const before = shown()
      const states: Array<string> = []
      running.subscribe(({ screen }) => void states.push(screen._tag))
      yield* SubscriptionRef.set(count, 2)
      yield* shows("Error LoadDefect ")
      expect(states).toEqual(["Failed"])
      const { screen } = running.snapshot()
      expect(screen).toMatchObject({ href: "/", layouts: [] })
      expect(screen._tag === "Failed" && screen.error instanceof LoadDefect && String(screen.error.cause)).toContain(
        "cannot draw 2",
      )
      // What the layout provided goes with it: trying again starts afresh.
      expect(released).toEqual([1])
      yield* SubscriptionRef.set(count, 1)
      yield* Effect.promise(() => running.reload())
      yield* shows(before)
    }),
)

it.live.each([
  ["page data", "refresh"],
  ["page data", "save"],
  ["resource", "refresh"],
  ["resource", "save"],
] as const)("new %s that cannot be drawn, after a %s", ([part, how]) =>
  Effect.gen(function* () {
    const { held, home, refresh, running, shows } = yield* mounted(part)
    yield* shows("Shell 1")
    if (how === "refresh") {
      held.value = 2
      yield* refresh
    } else yield* Effect.promise(() => running.act(home, "save", "/"))
    yield* shows("Error LoadDefect ")
    expect(running.snapshot().screen._tag).toBe("Failed")
    held.value = 3
    yield* Effect.promise(() => running.navigate("/other"))
    yield* refresh
    yield* Effect.promise(() => running.navigate("/"))
    yield* shows("Shell 3")
  }),
)

it.live("an optimistic change that cannot be drawn is the action's failure: taken back, and never sent", () =>
  Effect.gen(function* () {
    const { held, home, running, shows } = yield* mounted("page data")
    const failed = yield* Effect.promise(() => running.act(home, "guess", "/").then(() => "saved", String))
    expect(failed).toContain("ActionDefect")
    expect(held.value).toBe(1)
    yield* shows("Shell 1")
    expect(running.snapshot().screen._tag).toBe("Ready")
  }),
)

it.live("a component that catches its own error keeps its page", () =>
  Effect.gen(function* () {
    const { count, running, shows } = yield* mounted("caught")
    yield* SubscriptionRef.set(count, 2)
    yield* shows("Shell ?")
    expect(running.snapshot().screen._tag).toBe("Ready")
    yield* SubscriptionRef.set(count, 3)
    yield* shows("Shell 3")
  }),
)

it.live("an error view that throws in its turn is only logged", () =>
  Effect.gen(function* () {
    const { count, held, logs, refresh, running, shows } = yield* mounted("error view")
    held.value = 2
    yield* refresh
    yield* shows("Error LoadDefect 1")
    const { screenId } = running.snapshot().screen
    yield* SubscriptionRef.set(count, 2)
    yield* Effect.promise(() =>
      expect.poll(() => logs.join()).toContain("A part of the screen could not be drawn again"),
    )
    yield* shows("Error LoadDefect 1")
    expect(running.snapshot().screen.screenId).toBe(screenId)
    yield* Effect.promise(() => running.navigate("/other"))
    yield* shows("Shell Other")
  }),
)
