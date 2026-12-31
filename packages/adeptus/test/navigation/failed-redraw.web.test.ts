// @vitest-environment happy-dom
// What is on screen and can no longer be drawn is its page's failure, as when a navigation
// to it throws: the old picture does not stay as if it were true.
import { Context, Deferred, Effect, Layer, Logger, Match, Option, Schema, SchemaGetter, SubscriptionRef } from "effect"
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
    | "broken app error view"
    | "caught"
    | "page data"
    | "resource",
  { provided = Layer.empty, holds }: { readonly provided?: Layer.Layer<never>; readonly holds?: string } = {},
) {
  const held = { value: 1 }
  const released: Array<number> = []
  const count = yield* SubscriptionRef.make(1)
  const refusal = yield* Deferred.make<void>()
  const painted = yield* Deferred.make<void>()
  const transition = yield* Deferred.make<void>()
  const failures: Array<string> = []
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
    head: {
      uses: {},
      follows: () => ({ count }),
      compute: (screen, _, now) => ({ title: `${screen._tag} ${now.count}` }),
    },
    screens:
      part === "broken app error view"
        ? {}
        : {
            error: ({ error }, ui) => {
              if (part === "broken error view") throw new Error("cannot draw the error")
              return ui.el(
                "p",
                {},
                `Error ${error._tag} `,
                ...(part === "error view" ? [Live(ui, {}), After(ui, {})] : []),
              )
            },
          },
    view: (page, ui) =>
      ui.el(
        "main",
        {},
        ...Match.value(part).pipe(
          Match.whenOr("page component", "broken error view", "broken app error view", () => [Live(ui, {})]),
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
  const started: Array<string> = []
  const stopped: Array<string> = []
  const slow = Page.define({
    path: "/slow",
    commit: "immediate",
    load: () =>
      Effect.sync(() => void started.push("slow")).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() => Effect.sync(() => void stopped.push("slow"))),
      ),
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
      start(
        App.define({
          pages: [shell],
          screens: {
            error: Page.screen(({ error }, ui) => {
              failures.push(error._tag)
              if (part === "broken app error view") throw new Error("cannot draw the app's error")
              return ui.el("p", {}, "App error")
            }),
          },
        }),
        {
          root,
          provide: Layer.merge(logger, provided),
          navigation: Navigation.layerMemory("https://app.test/"),
          // A transition to `holds` returns long after it drew.
          renderer: (_, base) => ({
            ...base,
            show: (change, apply) =>
              change.to.href === holds
                ? base
                    .show(change, apply)
                    .pipe(
                      Effect.andThen(Deferred.succeed(painted, undefined)),
                      Effect.andThen(Deferred.await(transition)),
                    )
                : base.show(change, apply),
          }),
        },
      ),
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
    painted,
    transition,
    failures,
    started,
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
    const { count, logs, root, running, shows } = yield* mounted("error view", {
      provided: Layer.succeedContext(ScreenOverrides.context(session)),
    })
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

it.live.each([
  ["broken error view", "App error"],
  ["broken app error view", ""],
] as const)("a %s: the app's own is drawn once, or nothing, and the document follows the failure", ([part, left]) =>
  Effect.gen(function* () {
    const { count, failures, logs, running, shows } = yield* mounted(part)
    yield* shows("Shell 1")
    yield* SubscriptionRef.set(count, 2)
    yield* shows(left)
    expect(failures).toEqual(["LoadDefect"])
    expect(logs.join()).toContain("The failure of a screen could not be drawn")
    expect(running.snapshot().screen._tag).toBe("Failed")
    yield* SubscriptionRef.set(count, 3)
    yield* Effect.promise(() => expect.poll(() => document.title).toBe("Failed 3"))
    yield* Effect.promise(() => running.navigate("/other"))
    yield* shows("Shell Other")
  }),
)

it.live.each([
  ["caught", "/slow", "Shell Loading 1", "Slow LoadDefect"],
  ["layout component", "/other", "Shell 1Other", "App error"],
] as const)("a screen that fails before its transition ends starts nothing: %s", ([part, href, before, after]) =>
  Effect.gen(function* () {
    const { count, painted, released, running, shown, shows, started, transition } = yield* mounted(part, {
      holds: href,
    })
    const navigated = running.navigate(href)
    yield* Deferred.await(painted)
    yield* shows(before)
    yield* SubscriptionRef.set(count, 2)
    yield* Effect.promise(() => expect.poll(() => running.snapshot().screen._tag).toBe("Failed"))
    expect(shown()).toContain(after)
    yield* Deferred.succeed(transition, undefined)
    yield* Effect.promise(() => navigated)
    // The page before it ended with the navigation, and nothing holds the layout now.
    yield* Effect.promise(() => expect.poll(() => released).toEqual([1]))
    expect(started).toEqual([])
  }),
)

it.live.each(["fails", "stays"] as const)(
  "a page kept in its history entry that %s while its data is encoded: what follows only if it stays",
  (outcome) =>
    Effect.gen(function* () {
      const count = yield* SubscriptionRef.make(1)
      const encoding = yield* Deferred.make<void>()
      const encoded = yield* Deferred.make<void>()
      const events: Array<string> = []
      let watched = () => false
      /** A string whose encoder does `work` once the second visit to the page is drawn. */
      const encodedWith = (work: Effect.Effect<unknown>) =>
        Schema.String.pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.transform((value: string) => value),
            encode: SchemaGetter.transformEffect((value: string) =>
              Effect.as(Effect.when(work, Effect.sync(watched)), value),
            ),
          }),
        )
      const says = (event: string) => Effect.sync(() => void events.push(event))
      const Data = Query.define(`test/failed-redraw/kept/${outcome}`, {
        success: encodedWith(Effect.andThen(Deferred.succeed(encoding, undefined), Deferred.await(encoded))),
        staleTime: 0,
        whenStale: "draw",
        fetch: () => Effect.as(says("page read"), "page"),
      })
      const Fresh = Query.define(`test/failed-redraw/kept-fresh/${outcome}`, {
        success: encodedWith(says("resource encoded")),
        staleTime: "1 hour",
        fetch: () => Effect.succeed("fresh"),
      })
      const Stale = Query.define(`test/failed-redraw/kept-stale/${outcome}`, {
        success: Schema.String,
        staleTime: 0,
        whenStale: "draw",
        fetch: () => Effect.as(says("resource read"), "stale"),
      })
      const Live = Page.component({ uses: {}, follows: () => ({ count }) }, (_: {}, _services, ui, now) =>
        ui.el("b", {}, draw(now.count)),
      )
      const home = Page.define({ path: "/", view: (_, ui) => ui.el("p", {}, "Home") })
      const kept = Page.define({
        path: "/kept",
        persist: true,
        query: () => Route.query(Data, {}),
        resources: () => ({ fresh: Route.query(Fresh, {}), stale: Route.query(Stale, {}) }),
        view: (page, ui) => ui.el("p", {}, page.data, " ", Live(ui, {})),
      })
      const root = document.createElement("div")
      const running = yield* Effect.acquireRelease(
        Effect.promise(() =>
          start(App.define({ pages: [home, kept] }), {
            root,
            navigation: Navigation.layerMemory("https://app.test/"),
          }),
        ),
        (one) => Effect.promise(() => one.dispose()),
      )
      const settles = (href: "/" | "/kept", reads: number) =>
        Effect.promise(async () => {
          await running.navigate(href)
          await expect.poll(() => events.length).toBe(reads)
        })
      yield* Effect.promise(() => running.firstScreen())
      yield* settles("/kept", 2)
      yield* settles("/", 2)
      events.length = 0
      watched = () => running.snapshot().screen.href === "/kept"
      const navigated = running.navigate("/kept")
      yield* Deferred.await(encoding)
      expect(root.textContent).toBe("page 1")
      expect(events).toEqual([])
      if (outcome === "fails") {
        yield* SubscriptionRef.set(count, 2)
        yield* Effect.promise(() => expect.poll(() => running.snapshot().screen._tag).toBe("Failed"))
      }
      yield* Deferred.succeed(encoded, undefined)
      yield* Effect.promise(() => navigated)
      // Whatever starts late has started by then.
      yield* Effect.sleep(100)
      expect([...new Set(events)].sort()).toEqual(
        outcome === "fails" ? [] : ["page read", "resource encoded", "resource read"],
      )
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
