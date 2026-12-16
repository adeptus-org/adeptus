import { Effect, Layer, Schema, Fiber } from "effect"
import { KeyValueStore } from "effect/persistence"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

const form = (intent: string, fields: Record<string, string> = {}) => {
  const data = new FormData()
  data.set("intent", intent)
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}
const gate = () => {
  let open!: () => void
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, wait: Effect.promise(() => promise) }
}
const until = (ready: () => boolean) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 400 && !ready(); tries++) yield* Effect.sleep("3 millis")
    if (!ready()) throw new Error("Fixture did not reach the required state")
  })
const inspect = (router: { snapshot(): { screen: unknown } }) =>
  router.snapshot().screen as {
    _tag: string
    data: string
    resources: Record<string, { _tag: string; value: string }>
  }
const run = <A, R>(work: Effect.Effect<A, unknown, R>) =>
  Effect.scoped(work).pipe(
    Effect.provide(storeLayer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.merge(headless))),
  )
const open = (raw: string) => Navigation.makeMemory("https://app.test" + raw)
const provideBackend = (mem: { backend: Navigation.NavigationShape }) =>
  Layer.succeed(Navigation.Navigation, mem.backend)

describe("action correctness regressions", () => {
  it.live("an older refresh finishing last cannot overwrite the later mutation on screen", () =>
    run(
      Effect.gen(function* () {
        let record = "initial"
        const firstReadStarted = gate()
        const releaseFirstRead = gate()
        const secondReadEnded = gate()
        const route = Route.define({
          id: "record",
          load: () =>
            Effect.gen(function* () {
              const captured = record
              if (captured === "first") {
                firstReadStarted.open()
                yield* releaseFirstRead.wait
              }
              if (captured === "second") secondReadEnded.open()
              return captured
            }),
          actions: ({ action }) => ({
            set: action({
              input: Schema.Struct({ title: Schema.String }),
              optimistic: ({ input }) => input.title,
              run: ({ input }) =>
                Effect.sync(() => {
                  record = input.title
                }),
            }),
          }),
        })
        const mem = yield* open("/")
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: route }]) }).pipe(
          Effect.provide(provideBackend(mem)),
        )
        yield* until(() => inspect(router).data === "initial")
        yield* router.submit("/", form("set", { title: "first" }))
        yield* firstReadStarted.wait
        yield* router.submit("/", form("set", { title: "second" }))
        yield* secondReadEnded.wait
        yield* Effect.sleep("10 millis")
        releaseFirstRead.open()
        yield* Effect.sleep("20 millis")
        expect(record).toBe("second")
        expect(inspect(router).data).toBe("second")
      }),
    ),
  )

  it.live("an interrupted submit removes its optimistic patch and does not remain pending forever", () =>
    run(
      Effect.gen(function* () {
        const entered = gate()
        const route = Route.define({
          id: "record",
          load: () => Effect.succeed("saved"),
          actions: ({ action }) => ({
            set: action({
              optimistic: () => "optimistic",
              run: () =>
                Effect.gen(function* () {
                  entered.open()
                  yield* Effect.never
                }),
            }),
          }),
        })
        const mem = yield* open("/")
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: route }]) }).pipe(
          Effect.provide(provideBackend(mem)),
        )
        yield* until(() => inspect(router).data === "saved")
        const mutation = yield* Effect.forkChild(router.submit("/", form("set")))
        yield* entered.wait
        yield* until(() => inspect(router).data === "optimistic")
        yield* Fiber.interrupt(mutation)
        yield* Effect.sleep("10 millis")
        expect({
          value: inspect(router).data,
          pending: router.snapshot().actions["/#set"]?.status === "pending",
        }).toEqual({ value: "saved", pending: false })
      }),
    ),
  )

  it.live("tag invalidation refreshes visible route resources as well as the primary loader", () =>
    run(
      Effect.gen(function* () {
        let note = "old",
          pageReads = 0
        const recordListTag = Query.tag("record-list")
        class Note extends Query.Service<Note>()("review/action/Note", {
          success: Schema.String,
          staleTime: "1 hour",
          tags: () => [recordListTag],
        }) {
          static readonly layer = this.toLayer(() => Effect.sync(() => note))
        }
        const route = Route.define({
          id: "record",
          load: {
            tags: () => [recordListTag],
            staleTime: "1 hour",
            run: () =>
              Effect.sync(() => {
                pageReads++
                return "base"
              }),
          },
          resources: () => ({ note: Route.query(Note, {}) }),
          actions: ({ action }) => ({
            edit: action({
              run: () =>
                Effect.sync(() => {
                  note = "new"
                }),
              invalidates: () => [recordListTag],
            }),
          }),
        })
        const mem = yield* open("/")
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: route }]) }).pipe(
          Effect.provide(provideBackend(mem)),
          Effect.provide(yield* Layer.build(Note.layer)),
        )
        yield* until(() => inspect(router).resources?.note?.value === "old")
        yield* router.submit("/", form("edit"))
        yield* until(() => pageReads >= 2)
        yield* Effect.sleep("10 millis")
        expect(inspect(router).resources.note.value).toBe("new")
      }),
    ),
  )

  it.live("invalidating a tag while its list is loading prevents committing the pre-mutation list as fresh", () =>
    run(
      Effect.gen(function* () {
        let title = "old"
        const began = gate(),
          release = gate()
        const myListsTag = Query.tag("my-lists")
        const note = Route.define({
          id: "record",
          load: () => Effect.succeed("note"),
          actions: ({ action }) => ({
            edit: action({
              run: () =>
                Effect.sync(() => {
                  title = "new"
                }),
              invalidates: () => [myListsTag],
            }),
          }),
        })
        const list = Route.define({
          id: "results",
          load: {
            staleTime: "1 hour",
            tags: () => [myListsTag],
            run: () =>
              Effect.gen(function* () {
                const response = title
                if (response === "old") {
                  began.open()
                  yield* release.wait
                }
                return response
              }),
          },
        })
        const mem = yield* open("/")
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: note },
            { path: "/list", route: list },
          ]),
        }).pipe(Effect.provide(provideBackend(mem)))
        yield* until(() => inspect(router).data === "note")
        const going = yield* Effect.forkChild(router.navigate("/list"))
        yield* began.wait
        yield* router.submit("/", form("edit"))
        release.open()
        yield* Fiber.join(going)
        yield* router.navigate("/")
        yield* router.navigate("/list")
        expect(inspect(router).data).toBe("new")
      }),
    ),
  )

  it.live("loading an uncached action key after its mutation reached the server does not apply it twice", () =>
    run(
      Effect.gen(function* () {
        let count = 0
        const received = gate(),
          reply = gate()
        const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
        const counter = Route.define({
          id: "counter",
          load: () => Effect.sync(() => count),
          actions: ({ action }) => ({
            add: action({
              optimistic: ({ data }) => data + 1,
              run: () =>
                Effect.gen(function* () {
                  count++
                  received.open()
                  yield* reply.wait
                }),
            }),
          }),
        })
        const mem = yield* open("/")
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/counter", route: counter },
          ]),
        }).pipe(Effect.provide(provideBackend(mem)))
        yield* until(() => inspect(router).data === "home")
        const pending = yield* Effect.forkChild(router.submit("/counter", form("add")))
        yield* received.wait
        yield* router.navigate("/counter")
        const valueWhilePending = inspect(router).data
        reply.open()
        yield* Fiber.join(pending)
        expect(count).toBe(1)
        expect(valueWhilePending).toBe(1)
      }),
    ),
  )

  it.live("settling an older action keeps the newer submission of the same intent pending", () =>
    run(
      Effect.gen(function* () {
        const beganA = gate(),
          beganB = gate(),
          finishA = gate(),
          finishB = gate()
        const page = Route.define({
          id: "page",
          load: () => Effect.succeed("view"),
          actions: ({ action }) => ({
            save: action({
              input: Schema.Struct({ title: Schema.String }),
              run: ({ input }) =>
                Effect.gen(function* () {
                  const [began, finish] = input.title === "A" ? [beganA, finishA] : [beganB, finishB]
                  began.open()
                  yield* finish.wait
                }),
            }),
          }),
        })
        const mem = yield* open("/")
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(
          Effect.provide(provideBackend(mem)),
        )
        yield* until(() => inspect(router).data === "view")
        const a = yield* Effect.forkChild(router.submit("/", form("save", { title: "A" })))
        yield* beganA.wait
        const b = yield* Effect.forkChild(router.submit("/", form("save", { title: "B" })))
        yield* beganB.wait
        finishA.open()
        yield* Fiber.join(a)
        const runState = router.snapshot().actions["/#save"]
        finishB.open()
        yield* Fiber.join(b)
        expect(runState).toMatchObject({ status: "pending", input: { title: "B" } })
      }),
    ),
  )
})
