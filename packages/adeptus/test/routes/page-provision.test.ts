import { Context, Deferred, Effect, Fiber, Layer, Option, Schema, Stream } from "effect"
import { assert, expect, it } from "vitest"
import { Journal, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Organization extends Context.Service<Organization, string>()("test/Organization") {}
class Editor extends Context.Service<Editor, { readonly name: string; readonly instance: number }>()("test/Editor") {}
class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {}) {}

const org = Schema.Struct({ org: Schema.String })
const project = Schema.Struct({ ...org.fields, project: Schema.NumberFromString })
const platform = Layer.mergeAll(headless, layerMemory, Navigation.layerMemory("https://test.local/acme/1"))

it("runs the layout guard again when a sibling opens and on direct actions, before any page work", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const visits: string[] = []
      const layout = Route.define({
        id: "organization",
        params: org,
        guard: ({ params, url }) =>
          Effect.gen(function* () {
            expect(params.org).toBe("acme")
            visits.push(url.pathname)
            yield* Effect.when(Effect.fail(new Forbidden()), Effect.succeed(url.pathname.endsWith("/2")))
          }),
      })
      const first = Route.define({ id: "first", params: org })
      const second = Route.define({
        id: "second",
        params: org,
        load: () =>
          Effect.sync(() => {
            visits.push("read")
          }),
        actions: ({ action }) => ({
          save: action({
            run: () =>
              Effect.sync(() => {
                visits.push("write")
              }),
          }),
        }),
      })
      const routes = Route.tree([
        {
          path: "/:org",
          layout,
          children: [
            { path: "1", route: first },
            { path: "2", route: second },
          ],
        },
      ])
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      expect(visits).toEqual(["/acme/1"])
      yield* Effect.flip(router.act(second, "save", "/acme/2"))
      yield* Effect.exit(router.navigate("/acme/2"))
      expect(visits).toEqual(["/acme/1", "/acme/2", "/acme/2"])
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))

it("shares a page Layer with its view and action across search and refresh, retaining the old branch until the action ends", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const opened: string[] = []
      const closed: string[] = []
      const authorized: string[] = []
      const entered = yield* Deferred.make<number>()
      const resume = yield* Deferred.make<void>()
      const layout = Route.define({
        id: "organization",
        params: org,
        provides: ({ params }) =>
          Layer.effect(
            Organization,
            Effect.acquireRelease(
              Effect.sync(() => {
                opened.push(params.org)
                return params.org
              }),
              (name) =>
                Effect.sync(() => {
                  closed.push(name)
                }),
            ),
          ),
      })
      const editor = Route.define({
        id: "editor",
        params: project,
        search: Schema.Struct({ tab: Schema.optionalKey(Schema.String) }),
        guard: ({ params }) =>
          Effect.gen(function* () {
            const organization = yield* Organization
            authorized.push(organization + "/" + params.project)
          }),
        provides: ({ params }) =>
          Layer.effect(
            Editor,
            Effect.gen(function* () {
              const name = (yield* Organization) + "/" + params.project.toFixed()
              opened.push(name)
              yield* Effect.addFinalizer(() =>
                Effect.sync(() => {
                  closed.push(name)
                }),
              )
              return { name, instance: opened.length }
            }),
          ),
        load: () => Effect.map(Editor, (current) => current.instance),
        key: ({ params }) => params.org + "/" + params.project,
        actions: ({ action }) => ({
          save: action({
            run: () =>
              Effect.gen(function* () {
                const current = yield* Editor
                yield* Deferred.succeed(entered, current.instance)
                yield* Deferred.await(resume)
                return current.name
              }),
          }),
        }),
      })
      const routes = Route.tree([{ path: "/:org", layout, children: [{ path: ":project", route: editor }] }])
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      const original = router.snapshot().screen
      expect(original).toMatchObject({ _tag: "Ready", data: 2 })
      yield* router.navigate("/acme/1?tab=notes")
      expect(router.snapshot().screen.screenId).toBe(original.screenId)
      yield* router.reload
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: 2 })
      const save = yield* Effect.forkChild(router.act(editor, "save", "/acme/1"))
      expect(yield* Deferred.await(entered)).toBe(2)
      expect(authorized).toEqual(Array(4).fill("acme/1"))
      expect(opened).toEqual(["acme", "acme/1"])
      yield* router.navigate("/acme/2")
      yield* router.navigate("/globex/2")
      expect(opened).toEqual(["acme", "acme/1", "acme/2", "globex", "globex/2"])
      expect(closed).toEqual(["acme/2"])
      // The first action still needs its old services. Returning to that address
      // acquires a fresh instance even though the data key is already cached.
      yield* router.navigate("/acme/1")
      const returned = router.snapshot().screen
      assert(returned._tag === "Ready")
      expect(Context.getUnsafe(Option.getOrThrow(router.servicesOf(returned)), Editor).instance).toBe(7)
      expect(closed).toEqual(["acme/2", "globex/2", "globex"])
      yield* Deferred.succeed(resume, undefined)
      expect(yield* Fiber.join(save)).toBe("acme/1")
      expect(closed).toEqual(["acme/2", "globex/2", "globex", "acme/1", "acme"])
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))

it.each(["double click", "leave and return"])("shares the live Layer with an in-flight load on %s", (scenario) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const journal = yield* Journal.make()
      const finish = yield* Deferred.make<void>()
      const closed: number[] = []
      let attempts = 0
      let instances = 0
      let reads = 0
      const layout = Route.define({
        id: "workspace",
        params: org,
        provides: ({ params }) => Layer.succeed(Organization, params.org),
      })
      const editor = Route.define({
        id: "editor",
        params: project,
        guard: () =>
          Effect.sync(() => {
            attempts++
          }),
        provides: ({ params }) =>
          Layer.effect(
            Editor,
            Effect.acquireRelease(
              Effect.map(Organization, (name) => ({ name: name + "/" + params.project, instance: ++instances })),
              (value) =>
                Effect.sync(() => {
                  closed.push(value.instance)
                }),
            ),
          ),
        load: () =>
          Effect.gen(function* () {
            const value = yield* Editor
            reads++
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(finish)
            return value.instance
          }),
      })
      const routes = Route.tree([
        { path: "/", route: Route.define({ id: "home" }) },
        { path: "/:org", layout, children: [{ path: ":project", route: editor }] },
      ])
      const router = yield* Router.make({ routes }).pipe(Effect.provideService(Journal.RouterJournal, journal))
      yield* router.firstScreen
      const first = yield* Effect.forkChild(router.navigate("/acme/1"))
      yield* Deferred.await(started)
      yield* Effect.when(router.navigate("/"), Effect.succeed(scenario === "leave and return"))
      const latest = yield* Effect.forkChild(router.navigate("/acme/1"))
      // Hold the first load until the second attempt has acquired its page.
      yield* Stream.runHead(
        journal.stream.pipe(
          Stream.filter(
            (event) => event._tag === "ScopeChanged" && event.route === "editor" && event.action !== "closed",
          ),
          Stream.drop(1),
        ),
      )
      yield* Deferred.succeed(finish, undefined)
      yield* Fiber.await(first)
      yield* Fiber.join(latest)
      const screen = router.snapshot().screen
      expect(screen).toMatchObject({ _tag: "Ready", data: 1 })
      assert(screen._tag === "Ready")
      const mounted = Context.getUnsafe(Option.getOrThrow(router.servicesOf(screen)), Editor)
      expect(mounted.instance).toBe(screen.data)
      expect([attempts, instances, reads]).toEqual([2, 1, 1])
      expect(closed).toEqual([])
      yield* router.navigate("/")
      expect(closed).toEqual([1])
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(headless, layerMemory, Navigation.layerMemory("https://test.local/"))),
    ),
  ),
)

it("identifies a failed action provider without blaming its successful guard", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      class Offline extends Schema.TaggedError<Offline>()("Offline", {}) {}
      const page = Route.define({
        id: "editor",
        params: project,
        guard: () => Effect.void,
        provides: Layer.effectDiscard(Effect.fail(new Offline())),
        actions: ({ action }) => ({ save: action({ run: () => Effect.die("must not run") }) }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/:org/:project", route: page }]) })
      const failure = yield* Effect.flip(router.act(page, "save", "/acme/1"))
      expect(failure).toMatchObject({
        _tag: "ActionProviderFailed",
        routeId: "editor",
        intent: "save",
        error: { _tag: "Offline" },
      })
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))
