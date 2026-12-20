// A session recorded from the journal plays again the same: its inputs sent at their
// times, its loaders answered as they were, whatever the server says today.
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { Journal, Query, Replay, Route, Router, RunId } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { RouterService, RoutesOfTree } from "../../src"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

const Counter = Schema.Struct({ count: Schema.Number, at: Schema.Date })

const counterTag = Query.tag("counter")

function fixture(server: { count: number }) {
  const counter = Route.define({
    id: "counter",
    load: {
      key: () => "counter",
      tags: () => [counterTag],
      staleTime: "1 hour",
      success: Counter,
      run: () =>
        Effect.suspend(() =>
          Effect.as(Effect.sleep("20 millis"), { count: server.count, at: new Date(server.count * 1000) }),
        ),
    },
    actions: ({ action }) => ({
      bump: action({
        run: ({ formData }) => Effect.sync(() => (server.count += Number(formData.get("by") ?? 1))),
        invalidates: () => [counterTag],
      }),
    }),
  })
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  return Route.tree([
    { path: "/counter", route: counter },
    { path: "/", route: home },
  ])
}
type R = RoutesOfTree<ReturnType<typeof fixture>>

const session = <A>(
  server: { count: number },
  layers: Layer.Layer<never>,
  body: (router: RouterService<R>, store: Store.StoreShape) => Effect.Effect<A, unknown, import("effect").Scope.Scope>,
) => {
  const program = Effect.gen(function* () {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes: fixture(server) }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    return yield* body(router, yield* Store.fromPorts)
  })
  const services = storeLayer.pipe(
    Layer.provideMerge(KeyValueStore.layerMemory),
    Layer.merge(headless),
    Layer.merge(layers),
  )
  return Effect.scoped(Effect.provide(program, services))
}

const form = (intent: string, fields: Record<string, string>) => {
  const data = new FormData()
  data.set("intent", intent)
  for (const [name, value] of Object.entries(fields)) data.set(name, value)
  return data
}
const shown = (router: RouterService<R>) => {
  const screen = router.snapshot().screen
  return screen._tag === "Ready" ? screen.data : screen._tag
}

describe("a recorded session, played again", () => {
  const pending = {
    _tag: "ActionRun",
    seq: 1,
    at: 0,
    run: RunId.make(1),
    route: "counter",
    href: "/counter",
    intent: "bump",
    status: "pending",
  } as const

  it.effect("skips a redacted submit and asks for test inputs before the generated test can run", () =>
    Effect.gen(function* () {
      const codec = Schema.toCodecJson(Replay.Recording)
      const recording = Schema.decodeUnknownSync(codec)({ start: "/", events: [{ ...pending, fieldsRedacted: true }] })
      expect(Replay.inputsOf(recording)).toEqual([])
      const submitted: Array<string> = []
      yield* Effect.scoped(
        Replay.drive(
          recording,
          {
            navigate: () => Effect.void,
            traverse: () => Effect.void,
            submit: (_, intent) => Effect.sync(() => submitted.push(intent)),
          },
          0,
        ),
      )
      expect(submitted).toEqual([])
      const test = Replay.toVitest(recording)
      expect(test).toContain('"fieldsRedacted": true')
      expect(test).toContain("DevTools removed form inputs")
      expect(test.indexOf("DevTools removed form inputs")).toBeLessThan(test.indexOf("Replay.drive(recording"))
    }),
  )

  it("still submits legacy empty forms and supplied test fields when there is no redaction marker", () => {
    const submit = { _tag: "Submit", at: 0, href: "/counter", intent: "bump" }
    expect(Replay.inputsOf({ start: "/", events: [pending] })).toEqual([{ ...submit, fields: {} }])
    const fields = { by: "5" }
    expect(Replay.inputsOf({ start: "/", events: [{ ...pending, fields }] })).toEqual([{ ...submit, fields }])
  })

  it("drives live feed batches but leaves dependencies and server diagnostics alone", () => {
    const feed = {
      _tag: "KeysExpired",
      cause: "explicit",
      at: 20,
      seq: 2,
      parentIds: ["initial"],
      keys: ["query-family:Thread", "query:Thread:1"],
    } as const
    expect(
      Replay.inputsOf({ start: "/", events: [feed, { ...feed, cause: "dependency" }, { ...feed, origin: "server" }] }),
    ).toEqual([{ _tag: "Invalidate", at: 20, keys: feed.keys }])
    const requested = ["query-family:Thread"]
    expect(Replay.inputsOf({ start: "/", events: [{ ...feed, requested }] })).toEqual([
      { _tag: "Invalidate", at: 20, keys: requested },
    ])
  })

  it.effect("replays external expiry once alongside the action's own invalidation", () =>
    Effect.gen(function* () {
      // The session as the reader lived it.
      const journal = yield* Journal.make()
      const lived = yield* session({ count: 1 }, Layer.succeed(Journal.RouterJournal, journal), (router, store) =>
        Effect.gen(function* () {
          yield* Effect.sleep("50 millis")
          yield* router.navigate("/counter")
          yield* Effect.sleep("30 millis")
          yield* store.expire(["counter"])
          yield* Effect.sleep("30 millis")
          yield* router.submit("/counter", form("bump", { by: "5" }))
          yield* Effect.sleep("100 millis")
          return shown(router)
        }),
      )
      expect(lived).toEqual({ count: 6, at: new Date(6000) })

      // Saved as JSON, as the devtools export it, and read back.
      const codec = Schema.toCodecJson(Replay.Recording)
      const saved = JSON.stringify(Schema.encodeSync(codec)({ start: "/", events: yield* journal.events }))
      const recording = Schema.decodeUnknownSync(codec)(JSON.parse(saved))
      expect(Replay.inputsOf(recording).map((input) => input._tag)).toEqual(["Navigate", "Invalidate", "Submit"])

      // Played again against a server that says something else today.
      const replayed = yield* Journal.make()
      const server = { count: 100 }
      const again = yield* session(
        server,
        Layer.mergeAll(Layer.succeed(Journal.RouterJournal, replayed), Replay.answers(recording)),
        (router, store) =>
          Effect.gen(function* () {
            yield* Replay.drive(
              recording,
              {
                invalidate: store.expire,
                navigate: (href, history) => router.navigate(href, { history }),
                traverse: (href) => router.navigate(href),
                submit: (href, intent, fields) => router.submit(href, form(intent, fields)),
              },
              100,
            )
            return shown(router)
          }),
      )
      // The screen shows what the loaders answered then, the date decoded by its schema.
      expect(again).toEqual(lived)
      expect(Replay.outline(yield* replayed.events)).toEqual(Replay.outline(yield* journal.events))
      // The action ran again (its effect is the app's: it is not recorded), with its fields.
      expect(server.count).toBe(105)
    }),
  )
})

describe("outline diffs", () => {
  it("compares long sessions in linear space, keeping the minimal change", () => {
    const before = Array.from({ length: 20_000 }, (_, index) => `event ${index}`)
    const after = [...before.slice(0, 10_000), "loader broken failure", ...before.slice(10_001)]
    const diff = Replay.diffOutlines(before, after)
    expect(diff.filter((entry) => entry.kind !== "same")).toEqual([
      { kind: "removed", line: "event 10000" },
      { kind: "added", line: "loader broken failure" },
    ])
    expect(diff).toHaveLength(20_001)
  })
})
