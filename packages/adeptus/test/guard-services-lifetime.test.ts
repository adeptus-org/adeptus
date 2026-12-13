import { Context, Deferred, Effect, Fiber, Layer, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../src"
import { Navigation } from "../src/advanced"
import { layerMemory } from "./support/defaults"
import { headless } from "./support/headless"

class Connection extends Context.Service<Connection, { open: boolean }>()("test/branch/connection") {}

const app = Layer.merge(layerMemory, Navigation.layerMemory("https://example.test/"))
const home = Route.define({ id: "home", load: () => Effect.void })

it("holds the mounted layout's service across siblings and releases it after an action still using it", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const opened: Array<{ open: boolean }> = []
    const entered = yield* Deferred.make<void>()
    const allow = yield* Deferred.make<void>()
    const closed = yield* Deferred.make<void>()
    const provide = Route.guard(({ scope, branchScope }) => Effect.gen(function*() {
      expect(yield* Effect.scope).toBe(branchScope)
      expect(scope).not.toBe(branchScope)
      const connection = yield* Effect.acquireRelease(
        Effect.sync(() => { const connection = { open: true }; opened.push(connection); return connection }),
        (connection) => Effect.andThen(Effect.sync(() => { connection.open = false }), Deferred.succeed(closed, undefined)),
      )
      return Context.make(Connection, connection)
    }))
    const left = Route.define({
      id: "a", load: () => Effect.map(Connection, (connection) => connection.open),
    })
    const right = Route.define({
      id: "b", load: () => Effect.map(Connection, (connection) => connection.open),
      actions: ({ action }) => ({
        use: action({ run: () => Effect.gen(function*() {
          const connection = yield* Connection
          yield* Deferred.succeed(entered, undefined)
          yield* Deferred.await(allow)
          return connection.open
        }) }),
      }),
    })
    const group = Route.define({
      id: "group", load: () => Effect.void, guards: [provide],
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: home }, { path: "/group", layout: group, children: [{ path: "a", route: left }, { path: "b", route: right }] }]) })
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
  }).pipe(Effect.scoped, Effect.provide(app)), headless)))

it("holds scoped services for a shared resource finishing after its page unmounts", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const entered = yield* Deferred.make<void>()
    const allow = yield* Deferred.make<void>()
    const closed = yield* Deferred.make<void>()
    const observed = yield* Deferred.make<boolean>()
    const page = Route.define({
      id: "report",
      guards: [Route.guard(({ branchScope }) => Effect.gen(function*() {
        const connection = { open: true }
        yield* Scope.addFinalizer(branchScope, Effect.andThen(
          Effect.sync(() => { connection.open = false }), Deferred.succeed(closed, undefined),
        ))
        return Context.make(Connection, connection)
      }))],
      load: () => Effect.succeed("report"),
      resources: () => ({ detail: Route.query(Detail, {}) }),
    })
    // A query whose fetcher reads a service the branch's guard gives: from the read's
    // own context (the branch's), not from its Layer, which has none.
    class Detail extends Query.Service<Detail>()("test/branch/Detail", { success: Schema.String, staleTime: "1 minute" }) {
      static readonly layer = this.toLayer(() => Effect.gen(function*() {
        const connection = yield* Effect.serviceOption(Connection)
        yield* Deferred.succeed(entered, undefined)
        yield* Deferred.await(allow)
        yield* Deferred.succeed(observed, connection._tag === "Some" && connection.value.open)
        return "detail"
      }))
    }
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: home }, { path: "/report", route: page }]) }).pipe(Effect.provide(yield* Layer.build(Detail.layer)))
    yield* router.firstScreen
    yield* router.navigate("/report")
    yield* Deferred.await(entered)
    yield* router.navigate("/")
    expect(yield* Deferred.isDone(closed)).toBe(false)
    yield* Deferred.succeed(allow, undefined)
    expect(yield* Deferred.await(observed)).toBe(true)
    yield* Deferred.await(closed)
  }).pipe(Effect.scoped, Effect.provide(app)), headless)))

it("holds a branch's service for a defined query's resource finishing after its page unmounts", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const entered = yield* Deferred.make<void>()
    const allow = yield* Deferred.make<void>()
    const closed = yield* Deferred.make<void>()
    const observed = yield* Deferred.make<boolean>()
    // Its fetch reads the connection the branch's guard gives, where it is read.
    const Detail = Query.define("test/branch/DefinedDetail", {
      success: Schema.String,
      staleTime: "1 minute",
      fetch: () => Effect.gen(function*() {
        const connection = yield* Connection
        yield* Deferred.succeed(entered, undefined)
        yield* Deferred.await(allow)
        yield* Deferred.succeed(observed, connection.open)
        return "detail"
      }),
    })
    const page = Route.define({
      id: "report",
      guards: [Route.guard(({ branchScope }) => Effect.gen(function*() {
        const connection = { open: true }
        yield* Scope.addFinalizer(branchScope, Effect.andThen(
          Effect.sync(() => { connection.open = false }), Deferred.succeed(closed, undefined),
        ))
        return Context.make(Connection, connection)
      }))],
      load: () => Effect.succeed("report"),
      resources: () => ({ detail: Route.query(Detail, {}) }),
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: home }, { path: "/report", route: page }]) })
    yield* router.firstScreen
    yield* router.navigate("/report")
    yield* Deferred.await(entered)
    yield* router.navigate("/")
    expect(yield* Deferred.isDone(closed)).toBe(false)
    yield* Deferred.succeed(allow, undefined)
    expect(yield* Deferred.await(observed)).toBe(true)
    yield* Deferred.await(closed)
  }).pipe(Effect.scoped, Effect.provide(app)), headless)))

it("releases a branch whose navigation is superseded inside its guard", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const entered = yield* Deferred.make<void>()
    const closed = yield* Deferred.make<void>()
    const blocked = Route.define({
      id: "blocked", load: () => Effect.void,
      guards: [Route.guard(Effect.gen(function*() {
        yield* Effect.acquireRelease(Effect.void, () => Deferred.succeed(closed, undefined))
        yield* Deferred.succeed(entered, undefined)
        return yield* Effect.never
      }))],
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: home }, { path: "/blocked", route: blocked }]) })
    yield* router.firstScreen
    const pending = yield* Effect.forkChild(Effect.flip(router.navigate("/blocked")))
    yield* Deferred.await(entered)
    yield* router.navigate("/")
    expect(yield* Fiber.join(pending)).toMatchObject({ _tag: "NavigationAborted" })
    yield* Deferred.await(closed)
  }).pipe(Effect.scoped, Effect.provide(app)), headless)))
