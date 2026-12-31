// @vitest-environment happy-dom
// What is on screen and can no longer be drawn is its page's failure, as when a navigation
// to it throws: the old picture does not stay as if it were true.
import { Context, Deferred, Effect, Layer, Logger, Match, Option, Schema, SubscriptionRef } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { Store } from "../../src/advanced"
import { ActionDefect, LoadDefect } from "../../src/core/errors"
import { scopedInspection } from "../../src/dom/Inspection"
import * as ScreenOverrides from "../../src/dom/outlet/ScreenOverrides"
import * as Navigation from "../../src/navigation"
import { App, Page, start } from "../../src/web"

const thrown = new Error("cannot draw 2")
const draw = (value: number) => {
  if (value === 2) throw thrown
  return String(value)
}

/** A page at `/` in a layout, with every part that can fail by itself, and a page beside it. */
const mounted = Effect.fnUntraced(function* (
  part:
    | "page component"
    | "layout component"
    | "two components"
    | "error view"
    | "broken error view"
    | "caught"
    | "page data"
    | "resource",
  provided: Layer.Layer<never> = Layer.empty,
) {
  const held = { value: 1 }
  const released: Array<number> = []
  const count = yield* SubscriptionRef.make(1)
  const refusal = yield* Deferred.make<void>()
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
  const After = Page.component({ uses: {}, follows: () => ({ count }) }, (_: {}, _services, ui, now) =>
    ui.el("i", {}, String(now.count)),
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
      refused: action({
        input: Schema.Struct({}),
        optimistic: ({ data }) => data + 10,
        run: () => Effect.andThen(Deferred.await(refusal), Effect.die("refused")),
      }),
      endless: action({
        input: Schema.Struct({}),
        optimistic: ({ data }) => data + 1,
        run: () => Effect.never,
      }),
    }),
    screens: {
      error: ({ error }, ui) => {
        if (part === "broken error view") throw new Error("cannot draw the error")
        return ui.el("p", {}, `Error ${error._tag} `, ...(part === "error view" ? [Live(ui, {}), After(ui, {})] : []))
      },
    },
    view: (page, ui) =>
      ui.el(
        "main",
        {},
        ...Match.value(part).pipe(
          Match.whenOr("page component", "broken error view", () => [Live(ui, {})]),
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
  const stopped: Array<string> = []
  const slow = Page.define({
    path: "/slow",
    commit: "immediate",
    load: () => Effect.onInterrupt(Effect.never, () => Effect.sync(() => void stopped.push("slow"))),
    screens: {
      loading: (_, ui) => ui.el("p", {}, "Loading ", Live(ui, {})),
      error: ({ error }, ui) => ui.el("p", {}, `Slow ${error._tag}`),
    },
    view: (_, ui) => ui.el("p", {}, "Slow"),
  })
  const shell = App.layout({
    path: "/",
    provides: level,
    pages: [home, other, slow],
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
        provide: Layer.merge(logger, provided),
        navigation: Navigation.layerMemory("https://app.test/"),
      }),
    ),
    (one) => Effect.promise(() => one.dispose()),
  )
  yield* Effect.promise(() => running.firstScreen())
  const shown = () => root.textContent
  const shows = (text: string) => Effect.promise(() => expect.poll(shown).toBe(text))
  return {
    root,
    held,
    count,
    refusal,
    stopped,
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

it.live(
  "a change taken back that leaves another one that cannot be drawn: the page's failure, and its own outcome",
  () =>
    Effect.gen(function* () {
      const { home, refusal, running, shows } = yield* mounted("page data")
      const refused = running.act(home, "refused", "/").then(
        () => "saved",
        (error: unknown) => error,
      )
      yield* shows("Shell 11")
      void running.act(home, "endless", "/").catch(() => undefined)
      yield* shows("Shell 12")
      yield* Deferred.succeed(refusal, undefined)
      yield* shows("Error LoadDefect ")
      expect(running.snapshot().screen._tag).toBe("Failed")
      const error = yield* Effect.promise(() => refused)
      expect(error).toBeInstanceOf(ActionDefect)
      expect(error instanceof ActionDefect && String(error.cause)).toContain("refused")
    }),
)

it.live(
  "a loading view that can no longer be drawn: what it waited for ends",
  () =>
    Effect.gen(function* () {
      const { count, running, shows, stopped } = yield* mounted("caught")
      void running.navigate("/slow")
      yield* shows("Shell Loading 1")
      expect(stopped).toEqual([])
      yield* SubscriptionRef.set(count, 2)
      yield* shows("Slow LoadDefect")
      // A load nobody waits for has five seconds to be asked for again.
      yield* Effect.promise(() => expect.poll(() => stopped, { timeout: 8000 }).toEqual(["slow"]))
      yield* SubscriptionRef.set(count, 1)
      yield* Effect.promise(() => running.navigate("/other"))
      yield* shows("Shell Other")
    }),
  15_000,
)

it.live("a screen DevTools shows on purpose that can no longer be drawn leaves the real one alone", () =>
  Effect.gen(function* () {
    const session = yield* scopedInspection
    const { count, logs, root, running, shows } = yield* mounted(
      "error view",
      Layer.succeedContext(ScreenOverrides.context(session)),
    )
    const preview = Option.getOrThrow(session.inspectElement(root, root).screen)
    preview.setOverride("error")
    yield* shows("Shell Error LoadDefect 11")
    yield* SubscriptionRef.set(count, 2)
    yield* Effect.promise(() =>
      expect.poll(() => logs.join()).toContain("A part of the screen could not be drawn again"),
    )
    expect(running.snapshot().screen._tag).toBe("Ready")
    preview.setOverride("live")
    yield* shows("Shell 1")
  }),
)

it.live("an error view that throws at once: the app's own takes its place, and both errors are logged", () =>
  Effect.gen(function* () {
    const { count, logs, running, shown, shows } = yield* mounted("broken error view")
    yield* shows("Shell 1")
    yield* SubscriptionRef.set(count, 2)
    yield* Effect.promise(() => expect.poll(shown).toContain("Something went wrong loading this page."))
    expect(shown()).not.toContain("Shell")
    expect(logs.join()).toContain("The failure of a screen could not be drawn")
    expect(running.snapshot().screen._tag).toBe("Failed")
    yield* Effect.promise(() => running.navigate("/other"))
    yield* shows("Shell Other")
  }),
)

it.live("a component of an error view that throws is only logged, and the ones beside it are still drawn", () =>
  Effect.gen(function* () {
    const { count, held, logs, refresh, running, shows } = yield* mounted("error view")
    held.value = 2
    yield* refresh
    yield* shows("Error LoadDefect 11")
    const { screenId } = running.snapshot().screen
    yield* SubscriptionRef.set(count, 2)
    yield* Effect.promise(() =>
      expect.poll(() => logs.join()).toContain("A part of the screen could not be drawn again"),
    )
    yield* shows("Error LoadDefect 12")
    expect(running.snapshot().screen.screenId).toBe(screenId)
    yield* SubscriptionRef.set(count, 3)
    yield* shows("Error LoadDefect 33")
    yield* Effect.promise(() => running.navigate("/other"))
    yield* shows("Shell Other")
  }),
)
