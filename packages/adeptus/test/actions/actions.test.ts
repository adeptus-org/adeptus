import { Data, Effect, Fiber, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import type { RouterService, RoutesOfTree } from "../../src"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

class Refused extends Data.TaggedError("Refused")<{ readonly message: string }> {}

const notesTag = Query.tag("notes")

/** A tiny server: notes by id, and a list of their titles. */
function fixture() {
  const server = new Map<number, string>([[1, "one"]])
  const loads: Array<string> = []
  const refuse = new Set<string>()
  const params = Schema.Struct({ n: Schema.FiniteFromString })
  const note = Route.define({
    id: "note",
    params,
    load: {
      key: ({ params }) => `note:${params.n}`,
      run: ({ params }) =>
        Effect.sync(() => {
          loads.push(`note ${params.n}`)
          return server.get(params.n) ?? ""
        }).pipe(Effect.delay("5 millis")),
    },
    actions: ({ action }) => ({
      append: action({
        input: Schema.Struct({ text: Schema.String.check(Schema.isNonEmpty()) }),
        optimistic: ({ data, input }) => `${data}${input.text}`,
        run: ({ input, params }) =>
          Effect.gen(function* () {
            yield* Effect.sleep(input.text === "slow" ? "30 millis" : "10 millis")
            if (refuse.has(input.text)) return yield* new Refused({ message: `no ${input.text}` })
            server.set(params.n, `${server.get(params.n)}${input.text}`)
            return server.get(params.n)
          }),
        invalidates: () => [notesTag],
      }),
    }),
  })
  const list = Route.define({
    id: "list",
    load: {
      tags: () => [notesTag],
      staleTime: "1 hour",
      run: () =>
        Effect.sync(() => {
          loads.push("list")
          return [...server.values()]
        }),
    },
  })
  return {
    server,
    loads,
    refuse,
    routes: Route.tree([
      { path: "/", route: list },
      { path: "/notes/:n", route: note },
    ]),
  }
}

type F = ReturnType<typeof fixture>
type R = RoutesOfTree<F["routes"]>

const run = <A>(body: (router: RouterService<R>, f: F, entries: () => Array<string>) => Effect.Effect<A, unknown>) => {
  const f = fixture()
  const program = Effect.gen(function* () {
    // Time is the test's, not the machine's: a fiber moves the TestClock a millisecond
    // a turn, so every sleep (an action's, a loader's, the test's own) ends in the order
    // its durations say, however busy the machine is.
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes: f.routes }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* Effect.sleep("10 millis")
    return yield* body(router, f, memory.entries)
  })
  const services = storeLayer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.merge(headless))
  return Effect.scoped(Effect.provide(program, services))
}

const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(fields)) data.set(name, value)
  return data
}
const shown = (router: RouterService<R>) => {
  const screen = router.snapshot().screen
  return screen._tag === "Ready" ? screen.data : undefined
}

describe("actions", () => {
  it.effect("run without moving the URL or the history, shown at once and kept when made", () =>
    run((router, f, entries) =>
      Effect.gen(function* () {
        yield* router.navigate("/notes/1")
        const fiber = yield* Effect.forkChild(router.submit("/notes/1", form({ intent: "append", text: "+a" })))
        yield* Effect.sleep("2 millis")
        expect(shown(router)).toBe("one+a")
        expect(router.snapshot().actions["/notes/1#append"]?.status).toBe("pending")
        yield* Fiber.join(fiber)
        yield* Effect.sleep("40 millis")
        expect(shown(router)).toBe("one+a")
        expect(f.server.get(1)).toBe("one+a")
        expect(router.snapshot().actions["/notes/1#append"]?.status).toBe("done")
        expect(entries()).toEqual(["/", "/notes/1"])
      }),
    ),
  )

  it.effect("a refused change is taken back, with the action's typed error", () =>
    run((router, f) =>
      Effect.gen(function* () {
        yield* router.navigate("/notes/1")
        f.refuse.add("+x")
        const exit = yield* Effect.exit(router.submit("/notes/1", form({ intent: "append", text: "+x" })))
        expect(exit._tag).toBe("Failure")
        expect(shown(router)).toBe("one")
        const failed = router.snapshot().actions["/notes/1#append"]
        expect(failed?.status).toBe("error")
        expect(failed?.error?._tag === "ActionFailed" && failed.error.error).toBeInstanceOf(Refused)
      }),
    ),
  )

  it.effect("taking back one change leaves another made meanwhile", () =>
    run((router, f) =>
      Effect.gen(function* () {
        yield* router.navigate("/notes/1")
        f.refuse.add("slow")
        const failing = yield* Effect.forkChild(
          Effect.exit(router.submit("/notes/1", form({ intent: "append", text: "slow" }))),
        )
        const passing = yield* Effect.forkChild(
          Effect.exit(router.submit("/notes/1", form({ intent: "append", text: "+b" }))),
        )
        yield* Effect.sleep("6 millis")
        expect(shown(router)).toBe("oneslow+b")
        yield* Effect.sleep("60 millis")
        expect(shown(router)).toBe("one+b")
        yield* Fiber.join(failing)
        yield* Fiber.join(passing)
      }),
    ),
  )

  it.effect("what an action names goes old: the list loads again before it is drawn", () =>
    run((router, f) =>
      Effect.gen(function* () {
        const listLoads = () => f.loads.filter((label) => label === "list").length
        expect(listLoads()).toBe(1)
        yield* router.navigate("/notes/1")
        yield* router.submit("/notes/1", form({ intent: "append", text: "+c" }))
        yield* router.navigate("/")
        expect(listLoads()).toBe(2)
        expect(shown(router)).toEqual(["one+c"])
      }),
    ),
  )

  it.effect("fields that do not fit the input schema never reach the server", () =>
    run((router, f) =>
      Effect.gen(function* () {
        yield* router.navigate("/notes/1")
        const exit = yield* Effect.exit(router.submit("/notes/1", form({ intent: "append", text: "" })))
        expect(exit._tag).toBe("Failure")
        expect(router.snapshot().actions["/notes/1#append"]?.error?._tag).toBe("InvalidActionInput")
        expect(f.server.get(1)).toBe("one")
      }),
    ),
  )
})
