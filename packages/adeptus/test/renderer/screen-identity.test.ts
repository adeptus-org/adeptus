import { Deferred, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Inspector, Journal, Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const platform = (path: string) =>
  Layer.mergeAll(
    headless,
    layerMemory,
    Navigation.layerMemory(new URL(path, "https://app.test").href),
    Layer.succeed(Inspector.RouterInspector, {
      enabled: true,
      measurements: Inspector.measurements,
      attach: () => Effect.void,
      attachPainter: () => Effect.void,
    }),
  )

const fleet = Query.define("test/fleet", {
  args: { sat: Schema.String },
  success: Schema.String,
  fetch: ({ sat }) => Effect.succeed(sat),
})
const list = Route.define({
  id: "list",
  params: Schema.Struct({ section: Schema.String }),
  search: Schema.Struct({ sat: Schema.String, tab: Schema.optionalKey(Schema.String) }),
  query: ({ search }) => Route.query(fleet, { sat: search.sat }),
})
const routes = Route.tree([{ path: "/list/:section", route: list }])
const start = "/list/all?sat=terra"

it("traces the published keys and owners without consuming replay sequence numbers", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const router = yield* Router.make({ routes }).pipe(Effect.provideService(Journal.RouterJournal, journal))
      yield* router.firstScreen
      const original = router.snapshot().screen.screenId
      yield* router.navigate(start + "&tab=map")
      expect(router.snapshot().screen.screenId).toBe(original)
      // Another key read from the query alone: the page is told it in place.
      yield* router.navigate("/list/all?sat=aqua")
      expect(router.snapshot().screen.screenId).toBe(original)
      yield* router.navigate("/list/all?sat=aqua")
      yield* router.navigate("/list/live?sat=aqua")
      yield* router.reload
      yield* TestClock.adjust(1)
      yield* router.navigate("/list/live")
      yield* router.navigate(start)

      const events = yield* journal.events
      const identities = events.filter((event) => event._tag === "ScreenIdentityRecorded")
      const terra = fleet.keyOf({ sat: "terra" })
      const aqua = fleet.keyOf({ sat: "aqua" })
      expect(identities).toMatchObject([
        { reason: "initial", previousKey: null, nextKey: terra, screenId: original },
        { reason: "reused", previousKey: terra, nextKey: terra, previousScreenId: original, screenId: original },
        { reason: "reused", previousKey: terra, nextKey: aqua, previousScreenId: original, screenId: original },
        { reason: "same-address" },
        { reason: "path-changed" },
        { reason: "reload" },
        { reason: "invalid", previousKey: aqua, nextKey: null },
        { reason: "screen-changed", previousKey: null, nextKey: terra },
      ])
      for (const event of identities) {
        expect(event.seq).toBe(0)
        expect(Schema.decodeUnknownSync(Journal.RouterEvent)(event)).toEqual(event)
      }
      const history = events.filter((event) => event.seq > 0)
      expect(history.map((event) => event.seq)).toEqual(history.map((_, i) => i + 1))
    }).pipe(Effect.scoped, Effect.provide(platform(start)), Effect.provide(TestClock.layer())),
  ))

it("keeps identity measurements out of a journal without an inspector", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const router = yield* Router.make({ routes }).pipe(
        Effect.provideService(Journal.RouterJournal, journal),
        Effect.provideService(Inspector.RouterInspector, Inspector.noop),
      )
      yield* router.firstScreen
      yield* router.navigate(start + "&tab=map")
      const events = yield* journal.events
      expect(events.filter((event) => event._tag === "NavigationEnded")).toHaveLength(2)
      expect(events.some((event) => event._tag === "ScreenIdentityRecorded")).toBe(false)
    }).pipe(Effect.scoped, Effect.provide(platform(start))),
  ))

it("preserves page and layout service owners when only the search changes", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const search = Schema.Struct({ tab: Schema.String })
      const provides = Layer.effectDiscard(Effect.void)
      const page = Route.define({ id: "page", search, provides, key: () => "page", load: () => Effect.void })
      const layout = Route.define({ id: "layout", search, provides, key: () => "layout", load: () => Effect.void })
      const index = Route.define({ id: "index", key: () => "index", load: () => Effect.void })
      const routes = Route.tree([
        { path: "/page", route: page },
        { path: "/group", layout, index },
      ])
      const router = yield* Router.make({ routes }).pipe(Effect.provideService(Journal.RouterJournal, journal))
      yield* router.firstScreen
      yield* router.navigate("/page?tab=b")
      yield* router.navigate("/group?tab=a")
      yield* router.navigate("/group?tab=b")
      const events = yield* journal.events
      const identities = events.filter((event) => event._tag === "ScreenIdentityRecorded")
      expect(identities.map((event) => event.reason)).toEqual(["initial", "reused", "route-changed", "reused"])
      for (const event of identities.filter((event) => event.reason === "reused")) {
        expect(event.previousKey).toBe(event.nextKey)
        expect(event.screenId).toBe(event.previousScreenId)
      }
      expect(events.filter((event) => event._tag === "GuardEvaluated")).toEqual([])
      expect(events.filter((event) => event._tag === "ScopeChanged" && event.action === "reused")).toMatchObject([
        { route: "page" },
        { route: "layout" },
      ])
    }).pipe(Effect.scoped, Effect.provide(platform("/page?tab=a"))),
  ))

it("records both publications of an immediate navigation under one navigation id", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const data = yield* Deferred.make<string>()
      const home = Route.define({ id: "home", load: () => Effect.void })
      const slow = Route.define({ id: "slow", commit: "immediate", load: () => Deferred.await(data) })
      const routes = Route.tree([
        { path: "/", route: home },
        { path: "/slow", route: slow },
      ])
      const router = yield* Router.make({ routes }).pipe(Effect.provideService(Journal.RouterJournal, journal))
      yield* router.firstScreen
      yield* router.navigate("/slow")
      const loading = router.snapshot().screen
      expect(loading._tag).toBe("Loading")
      yield* Deferred.succeed(data, "arrived")
      yield* TestClock.adjust(1)
      const ready = router.snapshot().screen
      expect(ready._tag).toBe("Ready")
      expect((yield* journal.events).filter((event) => event._tag === "ScreenIdentityRecorded")).toMatchObject([
        { navigation: 1, reason: "initial" },
        { navigation: 2, reason: "loading", screenId: loading.screenId, nextKey: null },
        {
          navigation: 2,
          reason: "arrived",
          previousScreenId: loading.screenId,
          previousKey: null,
          screenId: ready.screenId,
        },
      ])
    }).pipe(Effect.scoped, Effect.provide(platform("/")), Effect.provide(TestClock.layer())),
  ))

it("rechecks addresses without mounting a new owner for the same query", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const visited: string[] = []
      const page = Route.define({
        id: "checked",
        guard: ({ url }) =>
          Effect.gen(function* () {
            visited.push(url.pathname + url.search)
            yield* Effect.when(Route.redirect(start + "&tab=map"), Effect.succeed(url.searchParams.has("redirect")))
          }),
        params: Schema.Struct({ section: Schema.String }),
        search: Schema.Struct({ sat: Schema.String, tab: Schema.optionalKey(Schema.String) }),
        query: ({ search }) => Route.query(fleet, { sat: search.sat }),
      })
      const routes = Route.tree([{ path: "/list/:section", route: page }])
      const router = yield* Router.make({ routes }).pipe(Effect.provideService(Journal.RouterJournal, journal))
      yield* router.firstScreen
      const original = router.snapshot().screen.screenId
      yield* router.navigate(start + "&tab=map")
      expect(router.snapshot().screen.screenId).toBe(original)
      yield* router.navigate(start + "&redirect=true")
      expect(router.snapshot().screen.href).toBe(start + "&tab=map")
      yield* router.navigate("/list/all?sat=aqua")
      yield* router.navigate("/list/live?sat=aqua")
      expect(visited).toEqual([
        start,
        start + "&tab=map",
        start + "&redirect=true",
        start + "&tab=map",
        "/list/all?sat=aqua",
        "/list/live?sat=aqua",
      ])
      const events = yield* journal.events
      expect(events.filter((event) => event._tag === "ScreenIdentityRecorded").map((event) => event.reason)).toEqual([
        "initial",
        "reused",
        "same-address",
        "reused",
        "path-changed",
      ])
      expect(events.some((event) => event._tag === "ScopeChanged" && event.route === "checked")).toBe(false)
      expect(events.filter((event) => event._tag === "GuardEvaluated").map((event) => event.outcome)).toEqual([
        "allow",
        "allow",
        "redirect",
        "allow",
        "allow",
        "allow",
      ])
    }).pipe(Effect.scoped, Effect.provide(platform(start))),
  ))

it("reruns a layout guard across siblings and on changed search without replacing the page", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const visits: string[] = []
      const group = Route.define({
        id: "section",
        search: Schema.Struct({ tab: Schema.String }),
        guard: ({ url }) =>
          Effect.sync(() => {
            visits.push(url.pathname + url.search)
          }),
      })
      const routes = Route.tree([
        {
          path: "/section",
          layout: group,
          children: [
            { path: "a", route: Route.define({ id: "a" }) },
            { path: "b", route: Route.define({ id: "b" }) },
          ],
        },
      ])
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      yield* router.navigate("/section/b?tab=one")
      const before = router.snapshot().screen.screenId
      yield* router.navigate("/section/b?tab=two")
      expect(visits).toEqual(["/section/a?tab=one", "/section/b?tab=one", "/section/b?tab=two"])
      expect(router.snapshot().screen.screenId).toBe(before)
    }).pipe(Effect.scoped, Effect.provide(platform("/section/a?tab=one"))),
  ))
