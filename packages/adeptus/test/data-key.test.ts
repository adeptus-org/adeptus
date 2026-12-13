import { Effect, Layer, Schema } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Journal, Query, Route, Router } from "../src"
import { Navigation, Store } from "../src/advanced"
import type { JournalWriter } from "../src/core/journal/Writer"
import { layerMemory } from "./support/defaults"
import { headless } from "./support/headless"

const params = Schema.Struct({ id: Schema.String })
const team = Route.define({ id: "team", params, load: ({ params }) => Effect.succeed(params.id) })
const feed = Route.define({
  id: "feed", params, search: Schema.Struct({ tab: Schema.String }),
  load: ({ search }) => Effect.succeed(search.tab),
})
const settings = Query.define("team/settings", {
  args: { id: Schema.String }, success: Schema.String, fetch: ({ id }) => Effect.succeed(id),
})
const details = Route.define({ id: "details", params, query: ({ params }) => Route.query(settings, params) })
const routes = Route.tree([{
  path: "/team/:id", layout: team, index: feed, children: [{ path: "details", route: details }],
}])

it("derives page, layout and query identities without a key option and keeps the same strings on the wire", () =>
  Effect.runPromise(Effect.gen(function*() {
    const journal = yield* Journal.make()
    const router = yield* Router.make({ routes }).pipe(Effect.provideService(Journal.RouterJournal, journal))
    yield* router.firstScreen
    yield* router.navigate("/team/42?tab=activity")
    yield* router.navigate("/team/42/details")
    yield* router.navigate("/team/42?tab=feed")
    const events = yield* journal.events
    const starts = events.filter(e => e._tag === "LoaderStarted")
    const queryKey = yield* settings.keyOfEffect({ id: "42" })
    const feedKey = "feed:/team/42?tab=feed"
    const expected = [
      ["team", "team:/team/42"],
      ["feed", feedKey],
      ["feed", "feed:/team/42?tab=activity"],
      ["details", queryKey],
    ]
    const encode = Schema.encodeSync(Journal.LoaderStarted)
    const entries = starts.map(event => {
      const { route, key } = encode(event)
      return [route, key]
    })
    expect(entries).toHaveLength(expected.length)
    expect(entries).toEqual(expect.arrayContaining(expected))
    expectTypeOf<ReturnType<typeof encode>["key"]>().toEqualTypeOf<string>()
    expect(events.filter(e => e._tag === "CacheHit" && e.route === "team")).toHaveLength(3)
    expect(events).toContainEqual(expect.objectContaining({ _tag: "CacheHit", route: "feed", key: feedKey }))
    expectTypeOf(queryKey).toEqualTypeOf<Store.DataKey>()
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(
    headless, layerMemory, Navigation.layerMemory("https://test.local/team/42?tab=feed"),
  )))))

it("uses the event's key type across the writer, the store and cache mutations", () => {
  type Identity = Parameters<JournalWriter["Service"]["loader"]>[0]
  type Key = typeof Journal.LoaderStarted.Type.key
  expectTypeOf<Identity>().toEqualTypeOf<Pick<typeof Journal.LoaderStarted.Type, "route" | "key">>()
  expectTypeOf<string>().not.toMatchTypeOf<Key>()
  expectTypeOf<Identity["route"]>().not.toMatchTypeOf<Key>()
  expectTypeOf<Parameters<Store.StoreShape["read"]>[0]>().toEqualTypeOf<Key>()
  expectTypeOf<Store.CacheKey<number>["name"]>().toEqualTypeOf<Key>()
  expectTypeOf<typeof Journal.LoaderEnded.Type.key>().toEqualTypeOf<Key>()
  expectTypeOf<typeof Journal.CacheHit.Type.key>().toEqualTypeOf<Key>()
  expectTypeOf<ReturnType<typeof settings.keyOf>>().toEqualTypeOf<Key | null>()
})
