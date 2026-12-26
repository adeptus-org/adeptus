// A page's load that read an input before it changed is no answer to that change: the
// refresh loads the page again, whatever becomes of that load (it fails, is interrupted,
// hangs, or lands and its held value is edited as it ends).
import { Effect, Layer, Match, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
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
