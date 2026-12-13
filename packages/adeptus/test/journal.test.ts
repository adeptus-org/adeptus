// A router writes what it does to its journal: its navigations, its loaders' calls, its
// actions' runs and the keys made old, numbered and timed by its clock.
import { Effect, Fiber, Layer, Schema, Stream, Tracer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Inspector, Journal, Query, Route, Router } from "../src"
import { Navigation } from "../src/advanced"
import { carryOperation, operations } from "../src/core/journal/Operations"
import type { RouterService, RoutesOfTree } from "../src"
import { storeLayer } from "./support/defaults"
import { headless } from "./support/headless"

const counterTag = Query.tag("counter")

function fixture() {
  const server = { count: 0 }
  const counter = Route.define({
    id: "counter",
    key: () => "counter",
    tags: () => [counterTag],
    staleTime: "1 hour",
    load: () => Effect.suspend(() => Effect.as(Effect.sleep("20 millis"), server.count)),
    actions: ({ action }) => ({
      bump: action({ run: () => Effect.sync(() => ++server.count), invalidates: () => [counterTag] }),
    }),
  })
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  return Route.tree([{ path: "/counter", route: counter }, { path: "/", route: home }])
}
type R = RoutesOfTree<ReturnType<typeof fixture>>

const run = <A>(journal: Journal.RouterJournal, body: (router: RouterService<R>) => Effect.Effect<A, unknown>, inspector: Inspector.RouterInspector = Inspector.noop, extra: Layer.Layer<never> = Layer.empty) => {
  const program = Effect.gen(function*() {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes: fixture() }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
    yield* Effect.sleep("50 millis")
    return yield* body(router)
  })
  const services = storeLayer.pipe(
    Layer.provideMerge(KeyValueStore.layerMemory),
    Layer.merge(headless),
    Layer.provideMerge(TestClock.layer()),
    Layer.merge(Layer.succeed(Journal.RouterJournal, journal)),
    Layer.merge(Layer.succeed(Inspector.RouterInspector, inspector)),
    Layer.merge(extra),
  )
  return Effect.runPromise(Effect.scoped(Effect.provide(program, services)))
}

const eventsOf = (journal: Journal.Kept) => Effect.runSync(journal.events)

const bump = () => {
  const data = new FormData()
  data.set("intent", "bump")
  return data
}

describe("the router's journal", () => {
  it("tells a navigation, its loader and an action's run, in order", async () => {
    const journal = Effect.runSync(Journal.make())
    await run(journal, (router) =>
      Effect.gen(function*() {
        yield* router.navigate("/counter")
        yield* router.submit("/counter", bump())
        yield* Effect.sleep("100 millis")
      }))
    const events = eventsOf(journal)
    // Numbered from 1, with no gap, and timed by the test clock.
    expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1))
    const seen = events.map((event) => event._tag === "NavigationStarted" || event._tag === "NavigationEnded"
      ? `${event._tag}:${event.navigation}`
      : event._tag)
    expect(seen).toContain("LoaderStarted")
    const navigation = events.find((event) => event._tag === "NavigationStarted" && event.href === "/counter")
    expect(navigation).toMatchObject({ kind: "push" })
    const ended = events.find((event) => event._tag === "NavigationEnded" && navigation?._tag === "NavigationStarted" && event.navigation === navigation.navigation)
    expect(ended).toMatchObject({ outcome: "committed", screen: "Ready" })
    const loads = events.filter((event) => event._tag === "LoaderEnded" && event.route === "counter")
    expect(loads[0]).toMatchObject({ outcome: "success", millis: 20 })
    expect(events.filter((event) => event._tag === "ActionRun").map((event) => event._tag === "ActionRun" && event.status))
      .toEqual(["pending", "done"])
    expect(events.find((event) => event._tag === "KeysExpired")).toMatchObject({ cause: "explicit", keys: expect.arrayContaining(["counter"]) })
    // After the run, the screen's loader is called again for what it made old.
    expect(loads.length).toBe(2)
    const action = events.find((event) => event._tag === "ActionRun")!
    const expired = events.find((event) => event._tag === "KeysExpired")!
    expect(action.operationId).toEqual(expect.any(String))
    expect(expired.parentIds).toEqual([action.operationId])
    expect(loads[1]?.parentIds).toEqual([expired.operationId])
    const chain = Journal.causalChain(events, loads[1]!)
    expect(chain).toEqual(Journal.causalChain(events, action))
    expect(chain).toContain(expired)
    expect(chain.filter((event) => event._tag === "ActionRun")).toHaveLength(2)
    expect(chain.filter((event) => event._tag === "LoaderStarted")).toHaveLength(1)
    expect(chain).not.toContain(loads[0])
    expect(Journal.causalChain(events, navigation!)).toContain(loads[0])
    expect(ended?.operationId).toEqual(navigation?.operationId)
  })

  it("follows explicit edges through clipped, cyclic and mixed-origin histories without using seq or time", () => {
    const sample = { _tag: "RenderPhaseRecorded", phase: "dom-patch", seq: 0, at: 0, label: "x", millis: 1 } as const
    const first = { ...sample, operationId: "a", parentIds: ["clipped"] }
    const second = { ...sample, operationId: "b", parentIds: ["clipped", "c"] }
    const third = { ...sample, operationId: "c", parentIds: ["b"] }
    const server = { ...first, origin: "server" } as const
    const events = [sample, first, { ...sample }, server, second, third]
    expect(Journal.causalChain(events, first)).toEqual([first, second, third])
    expect(Journal.causalChain(events, third)).toEqual([first, second, third])
    expect(Journal.causalChain(events, server)).toEqual([server])
    expect(Journal.causalChain(events, sample)).toEqual([sample])
  })

  it("keeps independent saves of the same key on separate chains", async () => {
    const journal = Effect.runSync(Journal.make())
    await run(journal, (router) => Effect.gen(function*() {
      yield* router.navigate("/counter")
      yield* router.submit("/counter", bump())
      yield* Effect.sleep("5 millis")
      yield* router.submit("/counter", bump())
      yield* Effect.sleep("100 millis")
    }))
    const events = eventsOf(journal)
    const saves = events.filter(e => e._tag === "ActionRun" && e.status === "pending")
    expect(saves).toHaveLength(2)
    for (const save of saves) {
      const chain = Journal.causalChain(events, save)
      expect(chain.filter(e => e._tag === "ActionRun" && e.status === "pending")).toEqual([save])
      expect(chain.filter(e => e._tag === "KeysExpired")).toHaveLength(1)
    }
  })

  it("tracks fan-in per key, with complete isolation between writers and no context wrappers when disabled", () => {
    const writer = operations(true)
    const other = operations(true)
    const message = Effect.runSync(writer.start(Effect.sync(() => carryOperation({}))))
    const a = writer.expiration(message)!
    const b = writer.expiration({})!
    expect(a.parentIds).toHaveLength(1)
    expect(other.expiration(message)?.parentIds).toEqual([])
    const during = writer.refresh([{ keys: ["a", "both"], operation: a }, { keys: ["b", "both"], operation: b }])
    const read = (key: string) => Effect.runSync(during(key)(Effect.sync(writer.current)))
    expect(read("a")?.parentIds).toEqual([a.operationId])
    expect(read("b")?.parentIds).toEqual([b.operationId])
    expect(read("both")?.parentIds).toEqual([a.operationId, b.operationId])
    expect(read("a")).toBe(read("a"))
    const disabled = operations(false)
    const work = Effect.succeed(1)
    expect(disabled.start(work)).toBe(work)
    expect(disabled.load("a")(work)).toBe(work)
    expect(disabled.refresh()("a")(work)).toBe(work)
    expect(disabled.expiration(message)).toBeUndefined()
  })

  it("every event encodes to JSON and decodes back", async () => {
    const journal = Effect.runSync(Journal.make())
    await run(journal, (router) => router.navigate("/counter"))
    const codec = Schema.toCodecJson(Journal.RouterEvent)
    for (const event of eventsOf(journal)) {
      const encoded = JSON.parse(JSON.stringify(Schema.encodeSync(codec)(event)))
      expect(Schema.decodeUnknownSync(codec)(encoded)).toEqual(event)
    }
  })

  it("a journal keeps its last events, and a fanout writes to each journal", async () => {
    const small = Effect.runSync(Journal.make({ size: 2 }))
    const all = Effect.runSync(Journal.make())
    await run(Journal.fanout(small, all, Journal.noop), (router) => router.navigate("/counter"))
    expect(eventsOf(small).map((event) => event.seq)).toEqual(eventsOf(all).slice(-2).map((event) => event.seq))
  })

  it("a kept journal is heard as a stream: what it keeps, then what follows", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const journal = yield* Journal.make({ size: 2 })
      journal.record({ _tag: "KeysExpired", seq: 1, at: 0, cause: "explicit", keys: ["a"] })
      journal.record({ _tag: "KeysExpired", seq: 2, at: 0, cause: "explicit", keys: ["b"] })
      journal.record({ _tag: "KeysExpired", seq: 3, at: 0, cause: "explicit", keys: ["c"] })
      const heard = yield* Effect.forkScoped(Stream.runCollect(Stream.take(journal.stream, 3)))
      yield* Effect.yieldNow
      journal.record({ _tag: "KeysExpired", seq: 4, at: 0, cause: "dependency", keys: ["d"] })
      const events = yield* Fiber.join(heard)
      expect(Array.from(events).map((event) => event.seq)).toEqual([2, 3, 4])
    }))))

  it("each event is told to the span it happens in, with no journal too", async () => {
    const told: Array<string> = []
    // A tracer whose spans tell the test each event they are given.
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options)
        const event = span.event.bind(span)
        span.event = (name, time, attributes) => {
          told.push(name)
          event(name, time, attributes)
        }
        return span
      },
    })
    await run(Journal.noop, (router) => router.navigate("/counter"), Inspector.noop, Layer.succeed(Tracer.Tracer, tracer))
    expect(told).toEqual(expect.arrayContaining(["router.NavigationStarted", "router.LoaderStarted", "router.LoaderEnded", "router.NavigationEnded"]))
  })

  it("an inspector gets the router's handle: a key it makes old loads again, as the app's would", async () => {
    const journal = Effect.runSync(Journal.make())
    const handles: Array<Inspector.RouterHandle> = []
    const inspector: Inspector.RouterInspector = { ...Inspector.noop, enabled: true, attach: (handle) => Effect.sync(() => void handles.push(handle)) }
    await run(journal, (router) =>
      Effect.gen(function*() {
        yield* router.navigate("/counter")
        expect(handles).toHaveLength(1)
        yield* handles[0]!.invalidate(["counter"])
        yield* Effect.sleep("50 millis")
      }), inspector)
    const after = eventsOf(journal).slice(eventsOf(journal).findIndex((event) => event._tag === "KeysExpired"))
    expect(after[0]).toMatchObject({ _tag: "KeysExpired", cause: "explicit", keys: ["counter"] })
    expect(after.some((event) => event._tag === "LoaderEnded" && event.route === "counter" && event.outcome === "success")).toBe(true)
  })
})
