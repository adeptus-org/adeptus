// A page's load that read an input before it changed is no answer to that change: the
// refresh loads the page again, whatever becomes of that load (it fails, is interrupted,
// hangs, or lands and its held value is edited as it ends).
import { Context, Effect, Fiber, Layer, Match, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import { LoadAttempt } from "../../src/core/store/LoadAttempt"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const platform = Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/"))
const advance = (millis: number) =>
  Effect.andThen(TestClock.adjust(millis), Effect.repeat(TestClock.adjust(0), { times: 3 }))

type Ending = "fail" | "interrupt" | "hang" | "landed-update" | "fail-invalidate"
const endings: ReadonlyArray<Ending> = ["fail", "interrupt", "hang", "landed-update", "fail-invalidate"]

it.effect.each(endings)("the page follows an input that changed while its load ran: %s", (ending) =>
  Effect.gen(function* () {
    const server = { version: 1 }
    const seen: Array<number> = []
    const child = Query.define("joins/child", {
      success: Schema.Number,
      staleTime: 2000,
      whenStale: "wait",
      fetch: () => Effect.sync(() => server.version),
    })
    // Its second build reads the child, then ends as `ending` says, 1.5 seconds later.
    const after = (built: string) =>
      Match.value(ending).pipe(
        Match.when("landed-update", () =>
          // Lands at once, and its load ends 1.5 seconds later.
          Effect.flatMap(LoadAttempt, (attempt) =>
            attempt ? Effect.as(Scope.addFinalizer(attempt.scope, Effect.sleep(1500)), built) : Effect.die("no load"),
          ),
        ),
        Match.when("hang", () => Effect.andThen(Effect.sleep(1500), Effect.never)),
        Match.when("interrupt", () => Effect.andThen(Effect.sleep(1500), Effect.interrupt)),
        Match.orElse(() => Effect.andThen(Effect.sleep(1500), Effect.fail("obsolete request failed"))),
      )
    const parent = Query.define("joins/parent", {
      success: Schema.String,
      error: Schema.String,
      staleTime: 1000,
      whenStale: "wait",
      fetch: () =>
        Effect.gen(function* () {
          const version = yield* Effect.orDie(child.get({}))
          seen.push(version)
          const built = `version ${version}`
          return yield* seen.length === 2 ? after(built) : Effect.succeed(built)
        }),
    })
    const page = Route.define({
      id: "p",
      search: Schema.Struct({ s: Schema.optional(Schema.String) }),
      query: () => Route.query(parent, {}),
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
    yield* router.firstScreen
    // The page is stale, its child is not: the next visit builds the page from child v1.
    yield* advance(1200)
    yield* Effect.forkChild(router.navigate("/?s=2"))
    yield* advance(100)
    expect(seen).toEqual([1, 1])
    if (ending === "landed-update") {
      const store = yield* Store.Store
      const key = yield* parent.keyOfEffect({})
      expect(yield* store.mutations.update(Store.key(key, Schema.String), (data) => data + "!")).toBe(true)
    }
    // The child changes while that build still runs.
    yield* advance(800)
    server.version = 2
    expect(yield* child.get({})).toBe(2)
    yield* advance(10)
    if (ending === "fail-invalidate") {
      server.version = 3
      yield* child.invalidate({})
    }
    yield* advance(12000)
    // A visit retries a load that hangs.
    if (ending === "hang") {
      yield* Effect.forkChild(router.navigate("/?s=3"))
      yield* advance(1000)
    }
    const { screen, origin, pending } = router.snapshot()
    expect({
      data: screen._tag === "Ready" && screen.data,
      href: screen.href,
      origin: origin?.phase,
      pending: Boolean(pending),
    }).toEqual({
      data: ending === "fail-invalidate" ? "version 3" : "version 2",
      href: ending === "hang" ? "/?s=3" : "/?s=2",
      origin: undefined,
      pending: false,
    })
  }).pipe(Effect.provide(platform)),
)

// The refresh joins the load that waits for the input's new answer. A later change to
// that input still loads the page again, in memory and over an atomic store, whatever
// becomes of the joined load.
const atomicStore = Store.layer.pipe(Layer.provideMerge(Store.ports(Cache.atomic(Cache.atomicMemory))))
/** What the input's server says of keeping it: nothing over its `staleTime: 0`, or that nobody may. */
const policies = ["never fresh", "no-store"] as const
const answered = (policy: (typeof policies)[number], respond: (headers: Headers) => void, version: number) =>
  Effect.sync(() => {
    if (policy === "no-store") respond(new Headers({ "cache-control": policy }))
    return version
  })
const laterChanges = (["land", "fail", "interrupt", "hang"] as const).flatMap((ending) =>
  (["invalidate", "get"] as const).flatMap((change) =>
    (["memory", "atomic"] as const).flatMap((store) => policies.map((policy) => ({ ending, change, store, policy }))),
  ),
)

it.effect.each(laterChanges)(
  "a change after the joined load read its input loads the page again: $ending, $change, $store, $policy",
  ({ ending, change, store, policy }) =>
    Effect.gen(function* () {
      const server = { version: 1 }
      let builds = 0
      const log = Query.define("joins/log", {
        success: Schema.Number,
        staleTime: 0,
        fetch: (_, { respond }) => Effect.suspend(() => answered(policy, respond, server.version)),
      })
      // Its second build reads the log, then ends as `ending` says, 1.5 seconds later.
      const opened = Query.define("joins/opened", {
        success: Schema.String,
        error: Schema.String,
        staleTime: "5 seconds",
        whenStale: "wait",
        fetch: () =>
          Effect.gen(function* () {
            builds++
            const built = `version ${yield* Effect.orDie(log.get({}))}`
            if (builds !== 2) return built
            yield* Effect.sleep(1500)
            return yield* Match.value(ending).pipe(
              Match.when("land", () => Effect.succeed(built)),
              Match.when("hang", () => Effect.never),
              Match.when("interrupt", () => Effect.interrupt),
              Match.orElse(() => Effect.fail("obsolete request failed")),
            )
          }),
      })
      const page = Route.define({
        id: "p",
        search: Schema.Struct({ s: Schema.optional(Schema.String) }),
        query: () => Route.query(opened, {}),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      yield* advance(1200)
      // The second build reads the log, whose new answer makes the page old: the refresh
      // joins that build, which has the answer.
      yield* Effect.forkChild(router.navigate("/?s=2"))
      yield* advance(500)
      expect(builds).toBe(2)
      // The log changes after that build read it.
      server.version = 2
      yield* change === "invalidate" ? log.invalidate({}) : Effect.asVoid(log.get({}))
      yield* advance(15000)
      const { screen, origin, pending } = router.snapshot()
      expect({
        data: screen._tag === "Ready" && screen.data,
        href: screen.href,
        origin: origin?.phase,
        pending: Boolean(pending),
        builds,
      }).toEqual({ data: "version 2", href: "/?s=2", origin: undefined, pending: false, builds: 3 })
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          store === "memory" ? layerMemory : atomicStore,
          headless,
          Navigation.layerMemory("https://app.test/"),
        ),
      ),
    ),
)

// The joined load ends without an answer, so the page holds nothing. It still follows
// its input: a change after that load ended, or a refresh given while it ran, builds it
// again. An atomic store answers on later ticks, which this clock lets through.
const settled = (millis: number) =>
  Effect.repeat(
    Effect.andThen(
      TestClock.adjust(millis / 10),
      Effect.repeat(
        Effect.andThen(
          TestClock.adjust(0),
          Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve))),
        ),
        { times: 6 },
      ),
    ),
    { times: 9 },
  )
const endedLoads = (["fail", "interrupt"] as const).flatMap((ending) =>
  (["invalidate", "get", "refresh", "refresh while it runs"] as const).flatMap((change) =>
    (["memory", "atomic"] as const).flatMap((store) => policies.map((policy) => ({ ending, change, store, policy }))),
  ),
)

it.effect.each(endedLoads)(
  "the page follows its input after the joined load ended without an answer: $ending, $change, $store, $policy",
  ({ ending, change, store, policy }) =>
    Effect.gen(function* () {
      const server = { version: 1 }
      let builds = 0
      const log = Query.define("joins/ended/log", {
        success: Schema.Number,
        staleTime: 0,
        fetch: (_, { respond }) => Effect.suspend(() => answered(policy, respond, server.version)),
      })
      const changeLog = Match.value(change).pipe(
        Match.when("invalidate", () => log.invalidate({})),
        Match.when("get", () => Effect.asVoid(log.get({}))),
        Match.orElse(() => log.refresh({})),
      )
      // Its second build reads the log, then fails or is interrupted 1.5 seconds later.
      const opened = Query.define("joins/ended/opened", {
        success: Schema.String,
        error: Schema.String,
        staleTime: "1 second",
        whenStale: "wait",
        fetch: () =>
          Effect.gen(function* () {
            builds++
            const built = `version ${yield* Effect.orDie(log.get({}))}`
            if (builds !== 2) return built
            yield* Effect.sleep(1500)
            return yield* ending === "fail" ? Effect.fail("obsolete request failed") : Effect.interrupt
          }),
      })
      const page = Route.define({
        id: "p",
        search: Schema.Struct({ s: Schema.optional(Schema.String) }),
        query: () => Route.query(opened, {}),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* Effect.forkChild(router.firstScreen)
      yield* settled(1200)
      yield* Effect.forkChild(router.navigate("/?s=2"))
      if (change === "refresh while it runs") {
        yield* settled(500)
        server.version = 2
        yield* Effect.forkChild(changeLog)
        yield* settled(5500)
      } else {
        yield* settled(6000)
        expect(builds).toBe(2)
        server.version = 2
        yield* Effect.forkChild(changeLog)
      }
      yield* settled(1000)
      const { screen } = router.snapshot()
      expect({ data: screen._tag === "Ready" && screen.data, href: screen.href, builds }).toEqual({
        data: "version 2",
        href: "/",
        builds: 3,
      })
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          store === "memory" ? layerMemory : atomicStore,
          headless,
          Navigation.layerMemory("https://app.test/"),
        ),
      ),
    ),
)

// Another tab over the same storage changes the page's input while each attempt of the joined load
// runs, or once its answer landed and the load still ends. This session hears of none of it, and
// the load ends with an answer already old. The refresh of the page still shown, whose visit left
// for another page, loads it again, or draws what the app wrote meanwhile.
const outdated = policies.flatMap((policy) =>
  (
    [
      { change: "each attempt", data: "version 5", builds: 6 },
      { change: "each attempt, edited here", data: "edited", builds: 5 },
      { change: "landed", data: "version 2", builds: 3 },
    ] as const
  ).map((outcome) => ({ policy, ...outcome })),
)
it.effect.each(outdated)(
  "an answer another tab made old is not the refresh's: $policy, $change",
  ({ policy, change, data, builds: expected }) =>
    Effect.gen(function* () {
      const backend = Context.get(yield* Layer.build(Cache.atomicMemory), Cache.AtomicStorage)
      const ports = Store.ports(Cache.atomic(Layer.succeed(Cache.AtomicStorage, backend)))
      const tab = yield* Effect.provide(Store.fromPorts, yield* Layer.build(ports))
      const server = { version: 1 }
      let builds = 0
      const log = Query.define("joins/tabs/log", {
        success: Schema.Number,
        staleTime: 0,
        fetch: (_, { respond }) => Effect.suspend(() => answered(policy, respond, server.version)),
      })
      const opened = Query.define("joins/tabs/opened", {
        success: Schema.String,
        staleTime: "1 second",
        whenStale: "wait",
        fetch: () =>
          Effect.gen(function* () {
            const build = ++builds
            const built = `version ${yield* log.get({})}`
            const attempt = yield* LoadAttempt
            const store = yield* Store.Store
            const changed = Effect.gen(function* () {
              server.version++
              yield* tab.expire([yield* log.keyOfEffect({})])
            }).pipe(Effect.orDie)
            if (build === 2 && attempt && change !== "each attempt")
              yield* Scope.addFinalizer(
                attempt.scope,
                change === "landed"
                  ? Effect.andThen(changed, Effect.sleep(100))
                  : store.set(Store.key(attempt.key, Schema.String), "edited"),
              )
            yield* Effect.sleep(100)
            // The first build is the first screen's, and the next four are the joined load's.
            if (change !== "landed" && build > 1 && build < 6) yield* changed
            return built
          }).pipe(Effect.orDie),
      })
      const page = Route.define({
        id: "p",
        search: Schema.Struct({ s: Schema.optional(Schema.String) }),
        query: () => Route.query(opened, {}),
      })
      const slow = Route.define({ id: "slow", load: () => Effect.as(Effect.sleep("5 seconds"), "slow") })
      yield* Effect.gen(function* () {
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: page },
            { path: "/slow", route: slow },
          ]),
        })
        yield* Effect.forkChild(router.firstScreen)
        yield* settled(2000)
        yield* Effect.forkChild(router.navigate("/?s=2"))
        yield* settled(50)
        yield* Effect.forkChild(router.navigate("/slow"))
        yield* settled(3000)
        const { screen } = router.snapshot()
        expect({ data: screen._tag === "Ready" && screen.data, href: screen.href, builds }).toEqual({
          data,
          href: "/",
          builds: expected,
        })
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Store.layer.pipe(Layer.provideMerge(ports)),
            headless,
            Navigation.layerMemory("https://app.test/"),
          ),
        ),
      )
    }),
)

// The app reads the page's query, or preloads it, with services of its own, and that load's
// input makes the page old: the page reads for itself, once, and the app's read keeps its answer.
const Reader = Context.Reference<string>("test/joins/Reader", { defaultValue: () => "screen" })
const askedByApp = policies.flatMap((policy) => [
  { policy, asked: "get", whenStale: "wait" } as const,
  { policy, asked: "preload", whenStale: "wait" } as const,
  // The cache answers the refresh with what the app's read just left there, stale at once.
  { policy, asked: "get", whenStale: "draw" } as const,
])
it.effect.each(askedByApp)(
  "a page does not take the answer the app asked for: $policy, $asked, $whenStale",
  ({ policy, asked, whenStale }) =>
    Effect.gen(function* () {
      let reads = 0
      const log = Query.define("joins/private/log", {
        success: Schema.String,
        staleTime: 0,
        fetch: (_, { respond }) =>
          Effect.gen(function* () {
            const read = ++reads
            yield* Effect.sleep(30)
            return `${yield* Reader} ${yield* answered(policy, respond, read)}`
          }),
      })
      const opened = Query.define("joins/private/opened", {
        success: Schema.String,
        ...(whenStale === "wait" ? { whenStale } : {}),
        fetch: () => Effect.orDie(log.get({})),
      })
      const page = Route.define({
        id: "p",
        search: Schema.Struct({ s: Schema.optional(Schema.String) }),
        query: () => Route.query(opened, {}),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* Effect.forkChild(router.firstScreen)
      yield* settled(500)
      const ask = asked === "get" ? opened.get({}) : Effect.as(router.preload("/?s=2"), "app 2")
      const app = yield* Effect.forkChild(Effect.provideService(ask, Reader, "app"))
      yield* settled(5000)
      const { screen } = router.snapshot()
      expect({ data: screen._tag === "Ready" && screen.data, reads, app: yield* Fiber.join(app) }).toEqual({
        data: "screen 3",
        reads: 3,
        app: "app 2",
      })
    }).pipe(Effect.provide(platform)),
)

const failures = [
  { policy: "never fresh", change: "invalidate" },
  { policy: "never fresh", change: "get" },
  { policy: "no-store", change: "get" },
] as const
it.effect.each(failures)("a failure of the app's own read is not the page's: $policy, $change", ({ policy, change }) =>
  Effect.gen(function* () {
    let reads = 0
    const log = Query.define("joins/failing/log", {
      success: Schema.Number,
      staleTime: 0,
      fetch: (_, { respond }) => Effect.suspend(() => answered(policy, respond, ++reads)),
    })
    const opened = Query.define("joins/failing/opened", {
      success: Schema.String,
      error: Schema.String,
      whenStale: "wait",
      fetch: () =>
        Effect.gen(function* () {
          const read = yield* Effect.orDie(log.get({}))
          yield* Effect.sleep(100)
          return yield* (yield* Reader) === "app" ? Effect.fail("the app may not") : Effect.succeed(`screen ${read}`)
        }),
    })
    const page = Route.define({ id: "p", query: () => Route.query(opened, {}) })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
    yield* Effect.forkChild(router.firstScreen)
    yield* settled(500)
    const asks = Effect.andThen(change === "invalidate" ? opened.invalidate({}) : Effect.void, opened.get({}))
    const app = yield* Effect.forkChild(Effect.flip(Effect.provideService(asks, Reader, "app")))
    yield* settled(3000)
    const { screen } = router.snapshot()
    expect({
      data: screen._tag === "Ready" && screen.data,
      refreshError: screen._tag === "Ready" && screen.refreshError,
      app: yield* Fiber.join(app),
    }).toEqual({ data: "screen 3", refreshError: undefined, app: "the app may not" })
  }).pipe(Effect.provide(platform)),
)

// The refresh reads again for the page it began on, while a visit to the same data draws the
// answer it refused: before the refresh ends, or after it, once a slower layout is in.
const visits = policies.flatMap((policy) => (["before", "after"] as const).map((drawn) => ({ policy, drawn })))
it.effect.each(visits)(
  "a visit drawn $drawn the refresh ends shows what the refresh read: $policy",
  ({ policy, drawn }) =>
    Effect.gen(function* () {
      const backend = Context.get(yield* Layer.build(Cache.atomicMemory), Cache.AtomicStorage)
      const ports = Store.ports(Cache.atomic(Layer.succeed(Cache.AtomicStorage, backend)))
      const tab = yield* Effect.provide(Store.fromPorts, yield* Layer.build(ports))
      const server = { version: 1 }
      let builds = 0
      const log = Query.define("joins/visits/log", {
        success: Schema.Number,
        staleTime: 0,
        fetch: (_, { respond }) => Effect.suspend(() => answered(policy, respond, server.version)),
      })
      const opened = Query.define("joins/visits/opened", {
        success: Schema.String,
        staleTime: "1 second",
        whenStale: "wait",
        fetch: () =>
          Effect.gen(function* () {
            const build = ++builds
            const built = `version ${yield* log.get({})}`
            const attempt = yield* LoadAttempt
            // Another tab changes the log as the visit's build lands.
            const changed = Effect.gen(function* () {
              server.version++
              yield* tab.expire([yield* log.keyOfEffect({})])
            }).pipe(Effect.orDie)
            if (build === 2 && attempt)
              yield* Scope.addFinalizer(attempt.scope, Effect.andThen(changed, Effect.sleep(100)))
            yield* Effect.sleep(100)
            return built
          }).pipe(Effect.orDie),
      })
      const side = Query.define("joins/visits/side", {
        args: { s: Schema.String },
        success: Schema.String,
        fetch: ({ s }) => Effect.as(Effect.sleep(drawn === "after" ? 1000 : 0), s),
      })
      const search = Schema.Struct({ s: Schema.optional(Schema.String) })
      const layout = Route.define({
        id: "l",
        search,
        query: ({ search }) => Route.query(side, { s: search.s ?? "" }),
      })
      const page = Route.define({ id: "p", search, query: () => Route.query(opened, {}) })
      yield* Effect.gen(function* () {
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", layout, index: page }]) })
        yield* Effect.forkChild(router.firstScreen)
        yield* settled(3000)
        yield* Effect.forkChild(router.navigate("/?s=2"))
        yield* settled(5000)
        const { screen } = router.snapshot()
        expect({ data: screen._tag === "Ready" && screen.data, href: screen.href }).toEqual({
          data: "version 2",
          href: "/?s=2",
        })
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Store.layer.pipe(Layer.provideMerge(ports)),
            headless,
            Navigation.layerMemory("https://app.test/"),
          ),
        ),
      )
    }),
)
