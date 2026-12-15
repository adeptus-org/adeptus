import { Cause, Clock, Effect, Layer, Option, Queue, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { ShippedEntry, type ReceivedLate } from "../../src/core/ServerPayload"
import { matchChain, rootsOf } from "../../src/core/route/Route"
import * as Shipped from "../../src/core/router/firstscreen/Shipped"
import { ownState } from "../../src/core/router/history/Entry"
import { entryAt } from "../../src/server/document/PayloadTiming"
import { branchEntry, sharedReads } from "../../src/server/document/RenderPayload"
import { layerMemory, memoryCache } from "../support/defaults"
import { headless } from "../support/headless"

const lifetime = { freshFor: 1000, usableFor: 3000 }
const noCache = { freshFor: 0, usableFor: null }
const success = { _tag: "Success", value: { revision: 2 } } as const
const settle = TestClock.adjust("1 millis")
const wire = Schema.fromJsonString(ShippedEntry)

interface Options {
  readonly history?: boolean
  readonly inline?: ShippedEntry["lifetime"]
  readonly cache?: typeof memoryCache
  readonly serverAge?: number
  readonly clientAge?: number
  readonly shared?: boolean
}

// A fresh document with the page in its HTML, an inline or streamed
// resource, and optionally a previous visit's copy in history.
const reload = Effect.fnUntraced(function* ({ history = true, inline, serverAge = 0, clientAge = 0, shared }: Options) {
  const calls: Array<RequestCache | undefined> = []
  const response = { control: "private, max-age=60" }
  const city = Query.define("hydration/city", {
    success: Schema.String,
    fetch: () => Effect.die("the document already supplied the city"),
  })
  const forecast = Query.define("hydration/forecast", {
    success: Schema.Struct({ revision: Schema.Number }),
    error: Schema.String,
    freshness: "http",
    fetch: (_, { cache, respond }) =>
      Effect.sync(() => {
        calls.push(cache)
        respond(new Headers({ "cache-control": response.control }))
        return { revision: 2 + calls.length }
      }),
  })
  const page = Route.define({
    id: "city",
    persist: true,
    query: () => Route.query(city, {}),
    resources: () => ({ forecast: Route.query(forecast, {}), ...(shared && { alias: Route.query(forecast, {}) }) }),
    actions: ({ action }) => ({
      refresh: action({ run: () => Effect.void, invalidates: () => [Route.query(forecast, {})] }),
    }),
  })
  const cityKey = yield* city.keyOfEffect({})
  const key = yield* forecast.keyOfEffect({})
  const query = forecast.definition.name
  const sent = (result: ShippedEntry["result"], lifetime: ShippedEntry["lifetime"]) =>
    Schema.decodeUnknownSync(wire)(
      Schema.encodeSync(wire)(entryAt({ key, query, result, lifetime, at: 1000 }, 1000 + serverAge)),
    )
  const state = {
    adeptus: {
      identity: "",
      data: { href: "/", key: cityKey, value: "city", usableUntil: null },
      resources: { forecast: { key, value: { revision: 1 }, usableUntil: null } },
    },
  }
  const memory = yield* Navigation.makeMemory("https://app.test/", history ? { state, activation: "reload" } : {})
  const queue = yield* Queue.unbounded<ReceivedLate, Cause.Done>()
  const receivedAt = (yield* Clock.currentTimeMillis) - clientAge
  const router = yield* Router.make({
    routes: Route.tree([{ path: "/", route: page }]),
    hydrate: {
      identity: "",
      render: "r",
      receivedAt,
      pending: inline ? [] : [{ key, query }],
      late: Stream.fromQueue(queue),
      entries: [
        { key: cityKey, query: city.definition.name, result: { _tag: "Success", value: "city" }, lifetime },
        ...(inline ? [sent(success, inline)] : []),
      ],
    },
  }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
  yield* router.firstScreen
  const arrive = (
    result: ShippedEntry["result"] = success,
    age = clientAge,
    timing: ShippedEntry["lifetime"] = lifetime,
  ) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      Queue.offer(queue, {
        identity: "",
        render: "r",
        receivedAt: now - age,
        entry: sent(result, timing),
      }),
    )
  const shown = () => {
    const screen = router.snapshot().screen
    return screen._tag === "Ready" ? screen.resources.forecast : undefined
  }
  const retained = () => ownState(memory.state()).resources?.forecast
  if (!inline) {
    expect(shown()).toMatchObject(history ? { _tag: "Ready", value: { revision: 1 } } : { _tag: "Loading" })
    expect(calls).toEqual([])
  }
  return { router, page, queue, key, calls, response, arrive, shown, retained }
})

const run = (
  exercise: (client: Effect.Success<ReturnType<typeof reload>>) => Effect.Effect<void, unknown>,
  options: Options = {},
) =>
  Effect.runPromise(
    Effect.flatMap(reload(options), exercise).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(headless, options.cache ?? memoryCache)),
      Effect.provide(TestClock.layer()),
    ),
  )

it("updates history when the newer resource is already in the document", () =>
  run(
    ({ calls, shown, retained }) =>
      Effect.gen(function* () {
        yield* settle
        expect(calls).toEqual([])
        expect(shown()).toMatchObject({ value: { revision: 2 } })
        expect(retained()?.value).toEqual({ revision: 2 })
      }),
    { inline: lifetime },
  ))

it("uses a fresh streamed resource over persisted history, then honors an explicit retry and refresh", () =>
  run(({ router, page, key, calls, arrive, shown, retained }) =>
    Effect.gen(function* () {
      yield* arrive()
      yield* settle
      expect(calls).toEqual([])
      expect(shown()).toMatchObject({ _tag: "Ready", value: { revision: 2 } })
      expect(retained()).toMatchObject({ key, value: { revision: 2 } })
      yield* router.retryResource(key)
      yield* settle
      expect(shown()).toMatchObject({ value: { revision: 3 } })
      yield* router.act(page, "refresh", "/")
      yield* settle
      expect(shown()).toMatchObject({ value: { revision: 4 } })
      expect(calls).toHaveLength(2)
    }),
  ))

it.each([
  { cache: memoryCache, history: false, mode: "memory" },
  { cache: memoryCache, history: true, mode: "memory" },
  { cache: Store.none, history: false, mode: "none" },
  { cache: Store.none, history: true, mode: "none" },
])("retries immediately and ignores the superseded chunk (cache $mode, history $history)", (options) =>
  run(
    ({ router, key, calls, arrive, shown, retained, queue }) =>
      Effect.gen(function* () {
        yield* settle
        yield* router.retryResource(key)
        yield* settle
        expect(calls).toEqual(["no-cache"])
        expect(shown()).toMatchObject({ _tag: "Ready", value: { revision: 3 } })
        yield* arrive()
        yield* Queue.end(queue)
        yield* settle
        expect(calls).toEqual(["no-cache"])
        expect(shown()).toMatchObject({ _tag: "Ready", value: { revision: 3 } })
        expect(router.snapshot().screen).toMatchObject({
          resources: { alias: { _tag: "Ready", value: { revision: 3 } } },
        })
        expect(retained()?.value).toEqual({ revision: 3 })
      }),
    { ...options, shared: true },
  ),
)

it("forces the retry over a newer cache hit without letting the late failure replace it", () =>
  run(({ router, key, calls, arrive, shown, retained }) =>
    Effect.gen(function* () {
      yield* router.store.adopt(key, { revision: 9 }, { lifetime })
      yield* settle
      yield* router.retryResource(key)
      yield* settle
      expect(calls).toEqual(["no-cache"])
      yield* arrive({ _tag: "Failure", error: "offline" })
      yield* settle
      expect(shown()).toMatchObject({ _tag: "Ready", value: { revision: 3 } })
      expect(retained()?.value).toEqual({ revision: 3 })
    }),
  ))

it("an invalidation supersedes the pending stream and a subsequent retry forces a new read", () =>
  run(({ router, key, page, calls, arrive, shown }) =>
    Effect.gen(function* () {
      yield* router.act(page, "refresh", "/")
      yield* settle
      expect(calls).toEqual(["no-cache"])
      yield* router.retryResource(key)
      yield* settle
      expect(calls).toEqual(["no-cache", "no-cache"])
      yield* arrive()
      yield* settle
      expect(shown()).toMatchObject({ _tag: "Ready", value: { revision: 4 } })
    }),
  ))

it.each([true, false])("keeps a newer fresh write while waiting for the stream (history %s)", (history) =>
  run(
    ({ router, key, calls, arrive, shown, retained }) =>
      Effect.gen(function* () {
        yield* router.store.adopt(key, { revision: 9 }, { lifetime })
        yield* arrive()
        yield* settle
        expect(calls).toEqual([])
        expect(shown()).toMatchObject({ value: { revision: 9 } })
        expect(retained()?.value).toEqual({ revision: 9 })
      }),
    { history },
  ),
)

it.each([
  { history: true, age: 1000, reason: "stale but usable" },
  { history: false, age: 1000, reason: "stale but usable" },
  { history: true, age: 3000, reason: "expired" },
  { history: false, age: 3000, reason: "expired" },
])("revalidates a $reason streamed value once (history $history)", ({ history, age }) =>
  run(
    ({ calls, arrive, shown, retained }) =>
      Effect.gen(function* () {
        yield* arrive(success, age)
        yield* settle
        expect(calls).toHaveLength(1)
        expect(shown()).toMatchObject({ value: { revision: 3 } })
        expect(retained()?.value).toEqual({ revision: 3 })
      }),
    { history },
  ),
)

const initiallyFresh = { freshFor: 500, usableFor: null }

it.each(
  [
    { shared: true, cache: memoryCache, mode: "memory" },
    { shared: false, cache: memoryCache, mode: "memory" },
    { shared: true, cache: Store.none, mode: "none" },
    { shared: false, cache: Store.none, mode: "none" },
  ].flatMap((options) => [
    { ...options, policy: "no-cache", timing: noCache, expected: 0 },
    { ...options, policy: "aged", timing: initiallyFresh, expected: 1 },
  ]),
)("respects $policy for the page (shared $shared, cache $mode)", ({ shared, cache, timing, expected }) =>
  Effect.runPromise(
    Effect.gen(function* () {
      let calls = 0
      const source = Query.define("hydration/level", {
        success: Schema.String,
        staleTime: "1 minute",
        fetch: () =>
          Effect.sync(() => {
            calls++
            return "new"
          }),
      })
      const layout = Route.define({ id: "shell", query: () => Route.query(source, {}) })
      const page = Route.define({
        id: "page",
        query: () => Route.query(source, {}),
        resources: () => ({ ...(shared && { alias: Route.query(source, {}) }) }),
      })
      const routes = Route.tree(shared ? [{ path: "/", layout, index: page }] : [{ path: "/", route: page }])
      const key = yield* source.keyOfEffect({})
      // A shared value can exhaust its freshness before the levels are
      // combined, or later while the document is being serialized.
      const chain = Option.getOrThrow(yield* matchChain(rootsOf(routes), new URL("https://app.test/")))
      if (chain.page._tag !== "Decoded") throw new Error("expected a decoded page")
      const levels = [...chain.layouts, chain.page]
      const now = yield* Clock.currentTimeMillis
      const reads = sharedReads(
        levels.map(({ route }) => ({
          key,
          routeId: route.id,
          lifetime: timing,
          at: shared ? now - 500 : now,
          data: "old",
          storable: true,
          inputs: [],
        })),
      )
      const { entry } = Option.getOrThrow(yield* branchEntry(reads)({ key, query: Route.query(source, {}) }))
      const initial = entryAt(entry, shared ? now : now + 500)
      const router = yield* Router.make({
        routes,
        hydrate: { identity: "", entries: [Schema.decodeUnknownSync(wire)(Schema.encodeSync(wire)(initial))] },
      })
      yield* router.firstScreen
      yield* settle
      expect(calls).toBe(expected)
      const data = expected ? "new" : "old"
      expect(router.snapshot().screen).toMatchObject({
        _tag: "Ready",
        data,
        ...(shared && { layouts: [{ data }], resources: { alias: { value: data } } }),
      })
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(Navigation.layerMemory("https://app.test/"), headless, cache)),
      Effect.provide(TestClock.layer()),
    ),
  ),
)

it.each(
  [
    { age: "server", serverAge: 500, clientAge: 0 },
    { age: "client", serverAge: 0, clientAge: 500 },
  ].flatMap((timing) =>
    [
      { ...timing, cache: memoryCache, mode: "memory" },
      { ...timing, cache: Store.none, mode: "none" },
    ].flatMap((options) => [
      { ...options, delivery: "inline", inline: initiallyFresh },
      { ...options, delivery: "stream" },
    ]),
  ),
)("revalidates equally after aging on the $age ($delivery, $mode)", (options) =>
  run(
    ({ calls, arrive, shown, retained }) =>
      Effect.gen(function* () {
        if (options.delivery === "stream") yield* arrive(success, options.clientAge, initiallyFresh)
        yield* settle
        expect(calls).toHaveLength(1)
        expect(shown()).toMatchObject({ value: { revision: 3 } })
        expect(retained()?.value).toEqual({ revision: 3 })
      }),
    options,
  ),
)

it.each([
  { history: true, delivery: "stream" },
  { history: false, delivery: "stream" },
  { history: true, delivery: "inline" },
  { history: false, delivery: "inline" },
])("$delivery data stale by design answers this screen only (history $history)", ({ history, delivery }) =>
  run(
    ({ router, key, calls, arrive, shown }) =>
      Effect.gen(function* () {
        if (delivery === "stream") yield* arrive(success, 0, noCache)
        yield* settle
        expect(shown()).toMatchObject({ value: { revision: 2 } })
        expect(calls).toEqual([])
        expect(router.store.peek(key)).toMatchObject(Option.some({ stale: true }))
        yield* router.navigate("/")
        yield* settle
        expect(calls).toHaveLength(1)
        expect(shown()).toMatchObject({ value: { revision: 3 } })
      }),
    delivery === "inline" ? { history, inline: noCache } : { history },
  ),
)

it("distinguishes an equal local write from the original inline answer", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const shipped = yield* Shipped.make()
      const source = Query.define("hydration/same", { success: Schema.String, fetch: () => Effect.succeed("same") })
      const key = yield* source.keyOfEffect({})
      const asked = Route.query(source, {})
      yield* shipped.accept(
        key,
        asked,
        {
          receivedAt: Option.none(),
          entry: { key, query: source.definition.name, lifetime: noCache, result: { _tag: "Success", value: "same" } },
        },
        "same",
      )
      expect(shipped.first.answersFirstRead(key, asked, "same")).toBe(true)
      yield* store.set(Store.key(key, Schema.String), "same")
      expect(shipped.first.answersFirstRead(key, asked, "same")).toBe(false)
    }).pipe(Effect.provide(layerMemory)),
  ))

const stale = { freshFor: 0, usableFor: 1000 }
it.each([
  { inline: stale, cache: memoryCache, delivery: "inline with memory" },
  { inline: stale, cache: Store.none, delivery: "inline without memory" },
  { cache: Store.none, delivery: "stream without memory" },
])("revalidates once during a finite stale-while-revalidate window ($delivery)", (options) =>
  run(
    ({ calls, shown, retained, arrive }) =>
      Effect.gen(function* () {
        if (!("inline" in options)) yield* arrive(success, 0, stale)
        yield* settle
        expect(calls).toHaveLength(1)
        expect(shown()).toMatchObject({ value: { revision: 3 } })
        expect(retained()?.value).toEqual({ revision: 3 })
      }),
    options,
  ),
)

it.each(["stream", "inline"])("honors a no-cache resource even when memory keeps nothing (%s)", (delivery) =>
  run(
    ({ router, key, calls, shown, arrive }) =>
      Effect.gen(function* () {
        if (delivery === "stream") yield* arrive(success, 0, noCache)
        yield* settle
        expect(shown()).toMatchObject({ value: { revision: 2 } })
        expect(calls).toEqual([])
        expect(router.store.peek(key)).toEqual(Option.none())
        yield* router.retryResource(key)
        yield* settle
        expect(calls).toHaveLength(1)
        expect(shown()).toMatchObject({ value: { revision: 3 } })
      }),
    delivery === "inline" ? { cache: Store.none, inline: noCache } : { cache: Store.none },
  ),
)

it("drops a saved resource when a missing stream falls back to a no-store response", () =>
  run(({ router, key, calls, response, queue, shown, retained }) =>
    Effect.gen(function* () {
      response.control = "private, no-store"
      yield* Queue.end(queue)
      yield* settle
      expect(calls).toHaveLength(1)
      expect(shown()).toMatchObject({ value: { revision: 3 } })
      expect(retained()).toBeUndefined()
      expect(router.store.peek(key)).toEqual(Option.none())
    }),
  ))

it("honors an invalidation before a late response even with persisted resources", () =>
  run(({ router, page, calls, arrive, shown, retained }) =>
    Effect.gen(function* () {
      yield* router.act(page, "refresh", "/")
      yield* arrive()
      yield* settle
      expect(calls).toHaveLength(1)
      expect(shown()).toMatchObject({ value: { revision: 3 } })
      expect(retained()?.value).toEqual({ revision: 3 })
    }),
  ))

it("shows the streamed failure over the previous resource until retried", () =>
  run(({ router, key, calls, arrive, shown }) =>
    Effect.gen(function* () {
      yield* arrive({ _tag: "Failure", error: "offline" })
      yield* settle
      expect(calls).toEqual([])
      expect(shown()).toMatchObject({ _tag: "Failed", error: { _tag: "LoadFailed", error: "offline" } })
      yield* router.retryResource(key)
      yield* settle
      expect(calls).toHaveLength(1)
      expect(shown()).toMatchObject({ value: { revision: 3 } })
    }),
  ))

it("delivers the response directly when the cache keeps nothing", () =>
  run(
    ({ calls, arrive, shown, retained }) =>
      Effect.gen(function* () {
        yield* arrive()
        yield* settle
        expect(calls).toEqual([])
        expect(shown()).toMatchObject({ value: { revision: 2 } })
        expect(retained()?.value).toEqual({ revision: 2 })
      }),
    { cache: Store.none },
  ))
