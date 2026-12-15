import { Context, Deferred, Effect, Fiber, Layer, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Connection extends Context.Service<Connection, { open: boolean }>()("test/branch/connection") {}

const app = Layer.merge(layerMemory, Navigation.layerMemory("https://example.test/"))
const home = Route.define({ id: "home", load: () => Effect.void })

it("holds the mounted layout's service across siblings and releases it after an action still using it", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const opened: Array<{ open: boolean }> = []
        const entered = yield* Deferred.make<void>()
        const allow = yield* Deferred.make<void>()
        const closed = yield* Deferred.make<void>()
        const provides = Layer.effect(
          Connection,
          Effect.acquireRelease(
            Effect.sync(() => {
              const connection = { open: true }
              opened.push(connection)
              return connection
            }),
            (connection) =>
              Effect.andThen(
                Effect.sync(() => {
                  connection.open = false
                }),
                Deferred.succeed(closed, undefined),
              ),
          ),
        )
        const left = Route.define({
          id: "a",
          load: () => Effect.map(Connection, (connection) => connection.open),
        })
        const right = Route.define({
          id: "b",
          load: () => Effect.map(Connection, (connection) => connection.open),
          actions: ({ action }) => ({
            use: action({
              run: () =>
                Effect.gen(function* () {
                  const connection = yield* Connection
                  yield* Deferred.succeed(entered, undefined)
                  yield* Deferred.await(allow)
                  return connection.open
                }),
            }),
          }),
        })
        const group = Route.define({
          id: "group",
          load: () => Effect.void,
          provides,
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            {
              path: "/group",
              layout: group,
              children: [
                { path: "a", route: left },
                { path: "b", route: right },
              ],
            },
          ]),
        })
        yield* router.firstScreen
        yield* router.navigate("/group/a")
        yield* router.navigate("/group/b")
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: true })
        const action = yield* Effect.forkChild(router.act(right, "use", "/group/b"))
        yield* Deferred.await(entered)
        yield* router.navigate("/")
        expect(opened).toEqual([{ open: true }])
        yield* Deferred.succeed(allow, undefined)
        expect(yield* Fiber.join(action)).toBe(true)
        yield* Deferred.await(closed)
        expect(opened).toEqual([{ open: false }])
        yield* router.navigate("/group/a")
        yield* router.navigate("/")
        expect(opened).toEqual([{ open: false }, { open: false }])
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("holds scoped services for a shared resource finishing after its page unmounts", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>()
        const allow = yield* Deferred.make<void>()
        const closed = yield* Deferred.make<void>()
        const observed = yield* Deferred.make<boolean>()
        const page = Route.define({
          id: "report",
          provides: Layer.effect(
            Connection,
            Effect.acquireRelease(
              Effect.sync<Connection["Service"]>(() => ({ open: true })),
              (connection) =>
                Effect.andThen(
                  Effect.sync(() => {
                    connection.open = false
                  }),
                  Deferred.succeed(closed, undefined),
                ),
            ),
          ),
          load: () => Effect.succeed("report"),
          resources: () => ({ detail: Route.query(Detail, {}) }),
        })
        // A query whose fetcher reads a service the branch provides: from the read's
        // own context (the branch's), not from its Layer, which has none.
        class Detail extends Query.Service<Detail>()("test/branch/Detail", {
          success: Schema.String,
          staleTime: "1 minute",
        }) {
          static readonly layer = this.toLayer(() =>
            Effect.gen(function* () {
              const connection = yield* Effect.serviceOption(Connection)
              yield* Deferred.succeed(entered, undefined)
              yield* Deferred.await(allow)
              yield* Deferred.succeed(observed, connection._tag === "Some" && connection.value.open)
              return "detail"
            }),
          )
        }
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/report", route: page },
          ]),
        }).pipe(Effect.provide(yield* Layer.build(Detail.layer)))
        yield* router.firstScreen
        yield* router.navigate("/report")
        yield* Deferred.await(entered)
        yield* router.navigate("/")
        expect(yield* Deferred.isDone(closed)).toBe(false)
        yield* Deferred.succeed(allow, undefined)
        expect(yield* Deferred.await(observed)).toBe(true)
        yield* Deferred.await(closed)
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("holds a branch's service for a defined query's resource finishing after its page unmounts", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>()
        const allow = yield* Deferred.make<void>()
        const closed = yield* Deferred.make<void>()
        const observed = yield* Deferred.make<boolean>()
        // Its fetch reads the connection the branch provides, where it is read.
        const Detail = Query.define("test/branch/DefinedDetail", {
          success: Schema.String,
          staleTime: "1 minute",
          fetch: () =>
            Effect.gen(function* () {
              const connection = yield* Connection
              yield* Deferred.succeed(entered, undefined)
              yield* Deferred.await(allow)
              yield* Deferred.succeed(observed, connection.open)
              return "detail"
            }),
        })
        const page = Route.define({
          id: "report",
          provides: Layer.effect(
            Connection,
            Effect.acquireRelease(
              Effect.sync<Connection["Service"]>(() => ({ open: true })),
              (connection) =>
                Effect.andThen(
                  Effect.sync(() => {
                    connection.open = false
                  }),
                  Deferred.succeed(closed, undefined),
                ),
            ),
          ),
          load: () => Effect.succeed("report"),
          resources: () => ({ detail: Route.query(Detail, {}) }),
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/report", route: page },
          ]),
        })
        yield* router.firstScreen
        yield* router.navigate("/report")
        yield* Deferred.await(entered)
        yield* router.navigate("/")
        expect(yield* Deferred.isDone(closed)).toBe(false)
        yield* Deferred.succeed(allow, undefined)
        expect(yield* Deferred.await(observed)).toBe(true)
        yield* Deferred.await(closed)
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("releases a branch whose navigation is superseded inside its guard", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>()
        const closed = yield* Deferred.make<void>()
        const blocked = Route.define({
          id: "blocked",
          load: () => Effect.void,
          guard: () =>
            Effect.gen(function* () {
              yield* Effect.acquireRelease(Effect.void, () => Deferred.succeed(closed, undefined))
              yield* Deferred.succeed(entered, undefined)
              return yield* Effect.never
            }),
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/blocked", route: blocked },
          ]),
        })
        yield* router.firstScreen
        const pending = yield* Effect.forkChild(Effect.flip(router.navigate("/blocked")))
        yield* Deferred.await(entered)
        yield* router.navigate("/")
        expect(yield* Fiber.join(pending)).toMatchObject({ _tag: "NavigationAborted" })
        yield* Deferred.await(closed)
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("reruns guards with the attempt scope and the parent Layer without remounting", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const steps: string[] = []
      const attempts: Scope.Scope[] = []
      const layout = Route.define({
        id: "group",
        guard: () =>
          Effect.gen(function* () {
            const scope = yield* Effect.scope
            expect(attempts).not.toContain(scope)
            attempts.push(scope)
            steps.push("first")
          }),
        provides: Layer.effect(
          Connection,
          Effect.gen(function* () {
            expect(yield* Effect.scope).not.toBe(attempts.at(-1))
            steps.push("open")
            return { open: true }
          }),
        ),
      })
      const page = Route.define({
        id: "mixed",
        guard: () =>
          Effect.gen(function* () {
            const connection = yield* Connection
            expect(yield* Effect.scope).toBe(attempts.at(-1))
            expect(connection.open).toBe(true)
            steps.push("last")
          }),
        load: () => Effect.map(Connection, (connection) => connection.open),
        key: () => "mixed",
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", layout, index: page }]) })
      yield* router.firstScreen
      const before = router.snapshot().screen.screenId
      yield* router.navigate("/?tab=two")
      expect(steps).toEqual(["first", "open", "last", "first", "last"])
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: true })
      expect(router.snapshot().screen.screenId).toBe(before)
    }).pipe(Effect.scoped, Effect.provide(app), Effect.provide(headless)),
  ))

it("a refused guard stops Layer construction, loads and direct actions", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      class Denied extends Schema.TaggedError<Denied>()("Denied", {}) {}
      const visited: string[] = []
      const restricted = Route.define({
        id: "restricted",
        guard: () =>
          Effect.gen(function* () {
            visited.push("guard")
            return yield* new Denied()
          }),
        provides: Layer.effectDiscard(
          Effect.sync(() => {
            visited.push("provide")
          }),
        ),
        load: () =>
          Effect.sync(() => {
            visited.push("load")
          }),
        actions: ({ action }) => ({
          edit: action({
            run: () =>
              Effect.sync(() => {
                visited.push("action")
              }),
          }),
        }),
      })
      const routes = Route.tree([
        { path: "/", route: home },
        { path: "/restricted", route: restricted },
      ])
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      const failure = yield* Effect.flip(router.navigate("/restricted"))
      expect(failure).toMatchObject({ _tag: "LoadFailed", error: { _tag: "Denied" } })
      yield* Effect.flip(router.act(restricted, "edit", "/restricted"))
      expect(visited).toEqual(["guard", "guard"])
    }).pipe(Effect.scoped, Effect.provide(app), Effect.provide(headless)),
  ))
