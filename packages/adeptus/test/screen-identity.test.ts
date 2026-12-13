import { Context, Deferred, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Inspector, Journal, Query, Route, Router } from "../src"
import { Navigation } from "../src/advanced"
import { layerMemory } from "./support/defaults"
import { headless } from "./support/headless"

const platform = (path: string) => Layer.mergeAll(
  headless, layerMemory, Navigation.layerMemory(new URL(path, "https://app.test").href),
  Layer.succeed(Inspector.RouterInspector, {
    enabled: true, measurements: Inspector.measurements, attach: () => Effect.void, attachPainter: () => Effect.void,
  }),
)

const fleet = Query.define("test/fleet", {
  args: { sat: Schema.String }, success: Schema.String, fetch: ({ sat }) => Effect.succeed(sat),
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
  Effect.runPromise(Effect.gen(function*() {
    const journal = yield* Journal.make()
    const router = yield* Router.make({ routes }).pipe(Effect.provideService(Journal.RouterJournal, journal))
    yield* router.firstScreen
    const original = router.snapshot().screen.screenId
    yield* router.navigate(start + "&tab=map")
    expect(router.snapshot().screen.screenId).toBe(original)
    yield* router.navigate("/list/all?sat=aqua")
    const changed = router.snapshot().screen.screenId
    expect(changed).toBeGreaterThan(original)
    yield* router.navigate("/list/all?sat=aqua")
    yield* router.navigate("/list/live?sat=aqua")
    yield* router.reload
    yield* TestClock.adjust(1)
    yield* router.navigate("/list/live")
    yield* router.navigate(start)

    const events = yield* journal.events
    const identities = events.filter(event => event._tag === "ScreenIdentityRecorded")
    const terra = fleet.keyOf({ sat: "terra" })
    const aqua = fleet.keyOf({ sat: "aqua" })
    expect(identities).toMatchObject([
      { reason: "initial", previousKey: null, nextKey: terra, screenId: original },
      { reason: "reused", previousKey: terra, nextKey: terra, previousScreenId: original, screenId: original },
      { reason: "key-changed", previousKey: terra, nextKey: aqua, previousScreenId: original, screenId: changed },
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
    const history = events.filter(event => event.seq > 0)
    expect(history.map(event => event.seq)).toEqual(history.map((_, i) => i + 1))
  }).pipe(Effect.scoped, Effect.provide(platform(start)), Effect.provide(TestClock.layer()))))

it("keeps identity measurements out of a journal without an inspector", () =>
  Effect.runPromise(Effect.gen(function*() {
    const journal = yield* Journal.make()
    const router = yield* Router.make({ routes }).pipe(
      Effect.provideService(Journal.RouterJournal, journal),
      Effect.provideService(Inspector.RouterInspector, Inspector.noop),
    )
    yield* router.firstScreen
    yield* router.navigate(start + "&tab=map")
    const events = yield* journal.events
    expect(events.filter(event => event._tag === "NavigationEnded")).toHaveLength(2)
    expect(events.some(event => event._tag === "ScreenIdentityRecorded")).toBe(false)
  }).pipe(Effect.scoped, Effect.provide(platform(start)))))

it("replaces a stable page key when a page guard or a scoped layout needs a new owner", () =>
  Effect.runPromise(Effect.gen(function*() {
    const journal = yield* Journal.make()
    const scope = Route.guard(Effect.succeed(Context.empty()))
    const search = Schema.Struct({ tab: Schema.String })
    const guarded = Route.define({ id: "guarded", search, guards: [scope], key: () => "guarded", load: () => Effect.void })
    const layout = Route.define({ id: "layout", search, guards: [scope], key: () => "layout", load: () => Effect.void })
    const index = Route.define({ id: "index", key: () => "index", load: () => Effect.void })
    const routes = Route.tree([{ path: "/guarded", route: guarded }, { path: "/group", layout, index }])
    const router = yield* Router.make({ routes }).pipe(Effect.provideService(Journal.RouterJournal, journal))
    yield* router.firstScreen
    yield* router.navigate("/guarded?tab=b")
    yield* router.navigate("/group?tab=a")
    yield* router.navigate("/group?tab=b")
    const identities = (yield* journal.events).filter(event => event._tag === "ScreenIdentityRecorded")
    expect(identities.map(event => event.reason)).toEqual(["initial", "guard", "route-changed", "layouts-changed"])
    for (const event of identities.filter(event => event.reason === "guard" || event.reason === "layouts-changed")) {
      expect(event.previousKey).toBe(event.nextKey)
      expect(event.screenId).toBeGreaterThan(event.previousScreenId)
    }
  }).pipe(Effect.scoped, Effect.provide(platform("/guarded?tab=a")))))

it("records both publications of an immediate navigation under one navigation id", () =>
  Effect.runPromise(Effect.gen(function*() {
    const journal = yield* Journal.make()
    const data = yield* Deferred.make<string>()
    const home = Route.define({ id: "home", load: () => Effect.void })
    const slow = Route.define({ id: "slow", commit: "immediate", load: () => Deferred.await(data) })
    const routes = Route.tree([{ path: "/", route: home }, { path: "/slow", route: slow }])
    const router = yield* Router.make({ routes }).pipe(Effect.provideService(Journal.RouterJournal, journal))
    yield* router.firstScreen
    yield* router.navigate("/slow")
    const loading = router.snapshot().screen
    expect(loading._tag).toBe("Loading")
    yield* Deferred.succeed(data, "arrived")
    yield* TestClock.adjust(1)
    const ready = router.snapshot().screen
    expect(ready._tag).toBe("Ready")
    expect((yield* journal.events).filter(event => event._tag === "ScreenIdentityRecorded")).toMatchObject([
      { navigation: 1, reason: "initial" },
      { navigation: 2, reason: "loading", screenId: loading.screenId, nextKey: null },
      { navigation: 2, reason: "arrived", previousScreenId: loading.screenId, previousKey: null, screenId: ready.screenId },
    ])
  }).pipe(Effect.scoped, Effect.provide(platform("/")), Effect.provide(TestClock.layer()))))
