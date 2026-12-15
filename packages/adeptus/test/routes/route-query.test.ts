// Routes that read a query (`Route.query`): its entries are the store's, keyed by the
// query and its arguments, and the router keeps pending, errors, actions and the screen.
import { Context, Effect, Fiber, Layer, Option, Schema } from "effect"
import type { Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { valueQuery } from "../support/value-query"
import type { AnyRoute, RouterService } from "../../src"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

const Project = Schema.Struct({ id: Schema.String, title: Schema.String, favorite: Schema.Boolean })
type Project = typeof Project.Type

class ProjectFailure extends Schema.TaggedError<ProjectFailure>()("ProjectFailure", {
  presentation: Schema.Literals(["origin", "destination"]),
  message: Schema.String,
}) {}

/** The server: its projects, what it was asked, and how the next answer goes. */
class Server extends Context.Service<
  Server,
  {
    readonly projects: Map<string, Project>
    readonly fetches: Array<string>
    readonly failing: Map<string, ProjectFailure>
    readonly refuse: Set<string>
  }
>()("test/Server") {
  static readonly layer = Layer.sync(Server, () => ({
    projects: new Map([
      ["1", { id: "1", title: "One", favorite: false }],
      ["2", { id: "2", title: "Two", favorite: false }],
    ]),
    fetches: [],
    failing: new Map<string, ProjectFailure>(),
    refuse: new Set<string>(),
  }))
}

class ProjectById extends Query.Service<ProjectById>()("test/ProjectById", {
  args: { id: Schema.String },
  success: Project,
  error: ProjectFailure,
  staleTime: "20 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const server = yield* Server
      return ({ id }) =>
        Effect.gen(function* () {
          server.fetches.push(id)
          yield* Effect.sleep("30 millis")
          const failure = server.failing.get(id)
          if (failure) return yield* failure
          return server.projects.get(id)!
        })
    }),
  )
}

const params = Schema.Struct({ id: Schema.String })

const change = (id: string, apply: (project: Project) => Project) =>
  Effect.gen(function* () {
    const server = yield* Server
    yield* Effect.sleep("50 millis")
    if (server.refuse.has(id)) return yield* Effect.fail("refused")
    const next = apply(server.projects.get(id)!)
    server.projects.set(id, next)
    return next
  })

const notes = valueQuery(
  "test/route-query/notes",
  Schema.Array(Schema.String),
  Effect.as(Effect.sleep("2 seconds"), ["a note"]),
)
const members = valueQuery(
  "test/route-query/members",
  Schema.Array(Schema.String),
  Effect.as(Effect.sleep("3 seconds"), ["a member"]),
)
const detail = Route.define({
  id: "detail",
  params,
  search: Schema.Struct({ open: Schema.optional(Schema.String) }),
  query: ({ params }) => Route.query(ProjectById, { id: params.id }),
  onLoadError: (error) => error.presentation,
  resources: () => ({ notes: Route.query(notes.query, {}), members: Route.query(members.query, {}) }),
  persist: true,
  actions: ({ action }) => ({
    favorite: action({
      optimistic: ({ data }) => ({ ...data, favorite: !data.favorite }),
      run: ({ params }) => change(params.id, (project) => ({ ...project, favorite: !project.favorite })),
    }),
  }),
})
const editor = Route.define({
  id: "editor",
  params,
  query: ({ params }) => Route.query(ProjectById, { id: params.id }),
  actions: ({ action }) => ({
    rename: action({
      input: Schema.Struct({ title: Schema.String }),
      optimistic: ({ data, input }) => ({ ...data, title: input.title }),
      run: ({ input, params }) => change(params.id, (project) => ({ ...project, title: input.title })),
    }),
  }),
})
const layout = Route.define({
  id: "layout",
  params,
  query: ({ params }) => Route.query(ProjectById, { id: params.id }),
})
const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
const routes = Route.tree([
  { path: "/", route: home },
  { path: "/projects/:id", layout: layout, index: detail, children: [{ path: "edit", route: editor }] },
])
type R = typeof home | typeof layout | typeof detail | typeof editor

const settle = (router: RouterService<AnyRoute>) =>
  Effect.gen(function* () {
    yield* Effect.sleep("5 millis")
    while (router.snapshot().pending || router.snapshot().screen._tag === "Loading") yield* Effect.sleep("5 millis")
  })

const screenOf = (router: RouterService<R>) => {
  const screen = router.snapshot().screen
  return {
    tag: screen._tag,
    routeId: screen.routeId,
    id: screen.screenId,
    data: screen._tag === "Ready" ? screen.data : undefined,
    layout: screen._tag === "Ready" || screen._tag === "Failed" ? screen.layouts[0]?.data : undefined,
  }
}

/** A document: its history and its store's memory, over the storage (sessionStorage,
 * say) and the server the test shares. */
const open = (start: string, state?: unknown) =>
  Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory(
      `https://app.test${start}`,
      state === undefined ? {} : { state, activation: "reload" },
    )
    const cache = yield* Layer.build(Layer.mergeAll(ProjectById.layer, notes.layer, members.layer, storeLayer))
    const router = yield* Router.make({ routes }).pipe(
      Effect.provide(cache),
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    // What the document drew first, before anything came back.
    const first = { source: router.snapshot().source, tag: router.snapshot().screen._tag, title: screenTitle(router) }
    yield* settle(router)
    return { router, memory, cache, first }
  })

const run = <A>(body: Effect.Effect<A, unknown, Scope.Scope | Server | KeyValueStore.KeyValueStore>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      // The test's clock moves a millisecond a turn: every sleep ends in the order its durations say.
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      return yield* body
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Server.layer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.provideMerge(TestClock.layer())),
      ),
    ),
  )

describe("Route.query", () => {
  it("a) the detail, the editor and the layout share one fetch when they ask for the same project at once", () =>
    run(
      Effect.provide(
        Effect.gen(function* () {
          const server = yield* Server
          const { router } = yield* open("/")
          // The detail and its layout load together; the editor, asked meanwhile, joins them.
          const toDetail = yield* Effect.forkChild(Effect.exit(router.navigate("/projects/1")))
          yield* Effect.sleep("5 millis")
          yield* router.navigate("/projects/1/edit")
          yield* Fiber.join(toDetail)
          expect(server.fetches).toEqual(["1"])
          expect(screenOf(router)).toMatchObject({
            tag: "Ready",
            routeId: "editor",
            data: { title: "One" },
            layout: { title: "One" },
          })
          // Back on the detail: fresh in the cache, no fetch at all.
          yield* router.navigate("/projects/1")
          expect(server.fetches).toEqual(["1"])
          expect(router.snapshot().source).toBe("cache")
        }),
        headless,
      ),
    ))

  it("b) with onLoadError origin, the failure is shown on the link and the URL does not move", () =>
    run(
      Effect.provide(
        Effect.gen(function* () {
          const server = yield* Server
          server.failing.set("2", new ProjectFailure({ presentation: "origin", message: "offline" }))
          const { memory, router } = yield* open("/")
          const result = yield* Effect.flip(router.navigate("/projects/2"))
          expect(result._tag).toBe("LoadFailed")
          expect(memory.backend.currentUrl().pathname).toBe("/")
          expect(screenOf(router).routeId).toBe("home")
          const link = router.link(router.snapshot(), "/projects/2")
          expect(link).toMatchObject({
            _tag: "Failed",
            error: { _tag: "LoadFailed", error: { _tag: "ProjectFailure", message: "offline" } },
          })
          expect(router.link(router.snapshot(), "/projects/1")._tag).toBe("Idle")
          // A retry once it works: the URL moves.
          server.failing.delete("2")
          yield* router.navigate("/projects/2")
          expect(memory.backend.currentUrl().pathname).toBe("/projects/2")
        }),
        headless,
      ),
    ))

  it("c) a confirmed change reaches the layout and the detail, shown at once and never twice", () =>
    run(
      Effect.provide(
        Effect.gen(function* () {
          const server = yield* Server
          const { router } = yield* open("/projects/1")
          const before = screenOf(router).id
          const acting = yield* Effect.forkChild(router.act(detail, "favorite", "/projects/1"))
          yield* Effect.sleep("10 millis")
          // Optimistic, on every part of the screen showing the entry.
          expect(screenOf(router)).toMatchObject({ data: { favorite: true }, layout: { favorite: true } })
          yield* Fiber.await(acting)
          // The refetch after the change: the server's word, the change counted once.
          yield* Effect.sleep("60 millis")
          expect(server.projects.get("1")!.favorite).toBe(true)
          expect(screenOf(router)).toMatchObject({ id: before, data: { favorite: true }, layout: { favorite: true } })
          expect(server.fetches).toEqual(["1", "1"])
        }),
        headless,
      ),
    ))

  it("c) a change the server refuses is taken back on both", () =>
    run(
      Effect.provide(
        Effect.gen(function* () {
          const server = yield* Server
          server.refuse.add("1")
          const { router } = yield* open("/projects/1/edit")
          const acting = yield* Effect.forkChild(
            Effect.exit(router.act(editor, "rename", "/projects/1/edit", { title: "Uno" })),
          )
          yield* Effect.sleep("10 millis")
          expect(screenOf(router)).toMatchObject({ data: { title: "Uno" }, layout: { title: "Uno" } })
          yield* Fiber.await(acting)
          expect(screenOf(router)).toMatchObject({ data: { title: "One" }, layout: { title: "One" } })
        }),
        headless,
      ),
    ))

  it("c) the query's entry invalidated by anyone reaches the mounted screen in place", () =>
    run(
      Effect.provide(
        Effect.gen(function* () {
          const server = yield* Server
          const { cache, router } = yield* open("/projects/1")
          const before = screenOf(router).id
          server.projects.set("1", { id: "1", title: "Uno", favorite: false })
          yield* ProjectById.invalidate({ id: "1" }).pipe(Effect.provide(cache))
          yield* Effect.sleep("50 millis")
          expect(screenOf(router)).toMatchObject({ id: before, data: { title: "Uno" }, layout: { title: "Uno" } })
        }),
        headless,
      ),
    ))

  it("d) slow notes and members do not hold the page's commit", () =>
    run(
      Effect.provide(
        Effect.gen(function* () {
          const { router } = yield* open("/")
          const started = yield* TestClockNow
          yield* router.navigate("/projects/1")
          expect((yield* TestClockNow) - started).toBeLessThan(200)
          const screen = router.snapshot().screen
          expect(screen._tag === "Ready" && screen.resources).toEqual({
            notes: { _tag: "Loading" },
            members: { _tag: "Loading" },
          })
          yield* Effect.sleep("3100 millis")
          const later = router.snapshot().screen
          expect(later._tag === "Ready" && later.resources).toEqual({
            notes: { _tag: "Ready", value: ["a note"] },
            members: { _tag: "Ready", value: ["a member"] },
          })
        }),
        headless,
      ),
    ))

  it("e) read 1, leave, change it to 2 and invalidate the query, come back: 2 is shown", () =>
    run(
      Effect.provide(
        Effect.gen(function* () {
          const server = yield* Server
          const { cache, router } = yield* open("/projects/1")
          expect(screenOf(router).data).toMatchObject({ title: "One" })
          yield* router.navigate("/")
          server.projects.set("1", { id: "1", title: "Two", favorite: false })
          yield* ProjectById.invalidate({ id: "1" }).pipe(Effect.provide(cache))
          yield* router.navigate("/projects/1")
          expect(screenOf(router)).toMatchObject({ data: { title: "Two" }, layout: { title: "Two" } })
          // And by Back too, after another change.
          yield* router.navigate("/")
          server.projects.set("1", { id: "1", title: "Three", favorite: false })
          yield* ProjectById.invalidate({ id: "1" }).pipe(Effect.provide(cache))
          yield* router.back
          yield* settle(router)
          // What the entry kept is drawn at once, and the server's word replaces it.
          yield* Effect.sleep("40 millis")
          expect(screenOf(router)).toMatchObject({
            routeId: "detail",
            data: { title: "Three" },
            layout: { title: "Three" },
          })
        }),
        headless,
      ),
    ))

  it("only the query changing updates the screen in place: no fetch, the same screen, its layout kept", () =>
    run(
      Effect.provide(
        Effect.gen(function* () {
          const server = yield* Server
          const { memory, router } = yield* open("/projects/1")
          const before = router.snapshot().screen
          yield* router.navigate("/projects/1?open=notes", { history: "replace" })
          const after = router.snapshot().screen
          expect(memory.backend.currentUrl().search).toBe("?open=notes")
          expect(after.screenId).toBe(before.screenId)
          expect(after._tag === "Ready" && after.search).toEqual({ open: "notes" })
          expect(after._tag === "Ready" && before._tag === "Ready" && after.layouts[0]?.key).toBe(
            before._tag === "Ready" ? before.layouts[0]?.key : null,
          )
          expect(server.fetches).toEqual(["1"])
          // Another project is another screen.
          yield* router.navigate("/projects/2?open=notes")
          expect(router.snapshot().screen.screenId).not.toBe(before.screenId)
        }),
        headless,
      ),
    ))

  it("F5 draws the entry's snapshot at once and fetches behind it, also one taken before a change", () =>
    run(
      Effect.provide(
        Effect.gen(function* () {
          const server = yield* Server
          const first = yield* open("/projects/1")
          const kept = first.memory.backend.currentState()
          // Changed on the server by someone else: the entry's snapshot is still the tab's latest word.
          server.projects.set("1", { id: "1", title: "Uno", favorite: false })
          // A reload of that document: drawn from the entry, then the server's answer.
          const reloaded = yield* open("/projects/1", kept)
          expect(reloaded.first).toEqual({ source: "persisted", tag: "Ready", title: "One" })
          expect(server.fetches).toEqual(["1", "1"])
          yield* Effect.sleep("40 millis")
          expect(reloaded.router.snapshot().source).toBe("network")
          expect(screenOf(reloaded.router)).toMatchObject({ data: { title: "Uno" }, layout: { title: "Uno" } })
          // A change made after the snapshot: no version is asked. The snapshot is drawn,
          // stale, and the server's word replaces it.
          yield* first.router.act(detail, "favorite", "/projects/1")
          const after = yield* open("/projects/1", kept)
          expect(after.first.source).toBe("persisted")
          yield* Effect.sleep("40 millis")
          expect(after.router.snapshot().source).toBe("network")
          expect(screenOf(after.router).data).toMatchObject({ favorite: true })
        }),
        headless,
      ),
    ))
})

const screenTitle = (router: RouterService<AnyRoute>) => {
  const screen = router.snapshot().screen
  // A project's title, when the screen shows one: the home page, drawn first, shows none.
  if (screen._tag !== "Ready") return undefined
  return Option.getOrUndefined(Option.map(Schema.decodeUnknownOption(Project)(screen.data), (project) => project.title))
}

const TestClockNow = Effect.clockWith((clock) => clock.currentTimeMillis)
