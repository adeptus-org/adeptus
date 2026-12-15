// The browser's router, without a browser: the guard sends visitors to sign in, and the
// list shows a change before the server confirms it and withdraws one it refuses.
import { Deferred, Effect, Exit, Fiber, Layer, Option } from "effect"
import { Router, Session } from "@adeptus/core"
import { Renderer, Store } from "@adeptus/core/advanced"
import { layerMemory } from "@adeptus/core/navigation"
import { afterEach, expect, it, vi } from "@effect/vitest"
import { app, list } from "../src/app"
import { MyTasks, TaskById } from "../src/queries"
import { type Task, TaskNotFound } from "../src/tasks"
import { Viewer } from "../src/viewer"
import { makeEntry, origin, Visitor } from "./support"

const tasks: ReadonlyArray<Task> = [
  { id: "1", title: "Annotate the Menabrea paper", notes: "", due: "", done: false },
  { id: "2", title: "Tabulate Bernoulli numbers", notes: "", due: "", done: false },
]

/** A browser signed in as `who`, or a visitor, whose reads answer `tasks`. */
const browser = (who: Option.Option<string>) =>
  Layer.mergeAll(
    layerMemory(origin + "/"),
    Session.fixed(Option.getOrElse(who, () => "")),
    Store.none,
    Renderer.headless,
    Layer.succeed(Viewer, { current: Effect.succeed(who) }),
    MyTasks.toLayer(() => Effect.succeed(tasks)),
    TaskById.toLayer(({ id }) =>
      Effect.fromOption(Option.fromUndefinedOr(tasks.find((task) => task.id === id))).pipe(
        Effect.mapError(() => new TaskNotFound({ id })),
      ),
    ),
  )

afterEach(() => {
  vi.restoreAllMocks()
})

it.effect("sends a visitor to the sign-in page", () =>
  Effect.gen(function* () {
    const router = yield* Router.make({ routes: app.tree })
    yield* router.firstScreen
    yield* router.navigate("/tasks")
    expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", href: "/login" })
  }).pipe(Effect.provide(browser(Option.none()))),
)

it.effect("shows a toggle at once and keeps it once the server saves it", () =>
  Effect.gen(function* () {
    const entry = makeEntry()
    const ada = new Visitor(entry)
    yield* Effect.promise(() => ada.signIn("ada", "lovelace-1815"))
    const answer = yield* Deferred.make<void>()
    // The form's POST reaches the real server entry, with Ada's cookies, once released.
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      await Effect.runPromise(Deferred.await(answer))
      const request = new Request(url, init)
      request.headers.set("origin", origin)
      request.headers.set("cookie", ada.cookie)
      return entry.handleRequest(request) ?? new Response(null, { status: 404 })
    })
    yield* Effect.gen(function* () {
      const router = yield* Router.make({ routes: app.tree })
      yield* router.firstScreen
      yield* router.navigate("/tasks")
      const saving = yield* Effect.forkChild(router.act(list, "toggle", "/tasks", { id: "2", done: "true" }))
      yield* Effect.yieldNow
      expect(router.snapshot().screen).toMatchObject({
        _tag: "Ready",
        href: "/tasks",
        data: [tasks[0], { ...tasks[1], done: true }],
      })
      yield* Deferred.succeed(answer, undefined)
      expect(yield* Fiber.join(saving)).toMatchObject({ id: "2", done: true })
    }).pipe(Effect.scoped, Effect.provide(browser(Option.some("ada"))))
    yield* Effect.promise(() => entry.dispose())
  }),
)

it.effect("withdraws a change the server refuses", () =>
  Effect.gen(function* () {
    const entry = makeEntry()
    const grace = new Visitor(entry)
    yield* Effect.promise(() => grace.signIn("grace", "hopper-1906"))
    // Grace's session cannot touch Ada's task 2: the server answers 404.
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const request = new Request(url, init)
      request.headers.set("origin", origin)
      request.headers.set("cookie", grace.cookie)
      return entry.handleRequest(request) ?? new Response(null, { status: 404 })
    })
    yield* Effect.gen(function* () {
      const router = yield* Router.make({ routes: app.tree })
      yield* router.firstScreen
      yield* router.navigate("/tasks")
      const refused = yield* Effect.exit(router.act(list, "toggle", "/tasks", { id: "2", done: "true" }))
      expect(Exit.isFailure(refused)).toBe(true)
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", href: "/tasks", data: tasks })
    }).pipe(Effect.scoped, Effect.provide(browser(Option.some("grace"))))
    yield* Effect.promise(() => entry.dispose())
  }),
)
