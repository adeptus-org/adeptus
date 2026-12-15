import { Cause, Effect, Exit, Fiber, Layer, Option, Result, Stream } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Route, Router } from "../../src"
import type { ActionFailureOf, ActionResultOf, AnyRoute, ErrorOf, RouteTree, TreeEntry } from "../../src"
import * as Navigation from "../../src/navigation"
import { matchChain, rootsOf } from "../../src/core/route/Route"
import * as Matches from "../../src/core/router/screen/Matches"
import { LoadFailed } from "../../src/core/errors"
import * as Operations from "../../src/core/router/navigation/Operations"
import * as Screens from "../../src/core/router/screen/Screens"
import * as ScreenNames from "../../src/core/router/screen/ScreenNames"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const platform = Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/"))
const price = Route.define({ id: "price", load: () => Effect.succeed(42) })
const word = Route.define({ id: "word", load: () => Effect.succeed("text") })
const denied = Route.define({ id: "denied", load: () => Effect.fail("denied" as const) })
const tree = Route.tree([
  { path: "/", route: price },
  { path: "/word", route: word },
  { path: "/denied", route: denied },
])

it("publishes the data of the mounted descriptor through all public state readers", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({ routes: tree })
      yield* router.firstScreen
      expect(Option.getOrUndefined(yield* Stream.runHead(router.changes))).toBe(router.snapshot())
      const first = (yield* router.state).screen
      if (first._tag !== "Ready" || first.routeId !== "price") throw new Error("Expected a ready price")
      expectTypeOf(first.data).toEqualTypeOf<number>()
      expect(first.data).toBe(42)
      const draws: Array<string> = []
      const stop = router.subscribe(({ screen }) => {
        if (screen._tag === "Ready" && screen.routeId === "word") {
          expectTypeOf(screen.data).toEqualTypeOf<string>()
          draws.push(screen.data)
        }
      })
      yield* router.navigate("/word")
      stop()
      expect(draws).toContain("text")
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", routeId: "word", data: "text" })
      const error = yield* Effect.flip(router.navigate("/denied"))
      if (error._tag !== "LoadFailed") throw new Error("Expected a load failure")
      expectTypeOf(error.error).toEqualTypeOf<"denied">()
      expect(error).toBe(router.snapshot().linkFailure?.error)
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))

it("exposes unknown data and errors after a catalog loses its descriptors", () => {
  const entries: ReadonlyArray<TreeEntry> = [{ path: "/", route: price }]
  const erased = Route.tree(entries)
  const start = Router.make({ routes: erased })
  type Screen = Effect.Success<typeof start>["snapshot"]
  type Ready = Extract<ReturnType<Screen>["screen"], { readonly _tag: "Ready" }>
  expectTypeOf<Ready["data"]>().toBeUnknown()
  expectTypeOf<Ready["params"][string]>().toBeUnknown()
  expectTypeOf<Ready["search"][string]>().toBeUnknown()
  expectTypeOf<Extract<Ready["resources"][string], { readonly _tag: "Ready" }>["value"]>().toBeUnknown()
  expectTypeOf<ErrorOf<AnyRoute>>().toBeUnknown()
  type FailedAction = Extract<ReturnType<Screen>["actions"][string]["error"], { _tag: "ActionFailed" }>
  expectTypeOf<FailedAction["error"]>().toBeUnknown()
  expectTypeOf<ActionResultOf<AnyRoute, string>>().toBeUnknown()
  expectTypeOf<ActionFailureOf<AnyRoute, string>>().toBeUnknown()
  expectTypeOf<ErrorOf<typeof price>>().toBeNever()
  expectTypeOf(erased).toMatchTypeOf<RouteTree<AnyRoute, unknown, unknown, AnyRoute>>()

  // This concrete tree requires no external services even when its route types are forgotten.
  const widened: RouteTree<AnyRoute, never, never, never> = tree
  return Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({ routes: widened })
      yield* router.firstScreen
      const screen = router.snapshot().screen
      if (screen._tag !== "Ready") throw new Error("Expected a ready price")
      expectTypeOf(screen.data).toBeUnknown()
      expect(screen.data).toBe(42)
      const failure = yield* Effect.flip(router.navigate("/denied"))
      if (failure._tag !== "LoadFailed") throw new Error("Expected a load failure")
      expectTypeOf(failure.error).toBeUnknown()
      expect(failure.error).toBe("denied")
    }).pipe(Effect.scoped, Effect.provide(platform)),
  )
})

it("includes optional index and child descriptors in the state union", () => {
  const layout = Route.define({ id: "layout", load: () => Effect.succeed(false) })
  const entry: {
    path: "/"
    layout: typeof layout
    index?: typeof price
    children?: ReadonlyArray<{ path: "word"; route: typeof word }>
  } = { path: "/", layout, index: price, children: [{ path: "word", route: word }] }
  const optional = Route.tree([entry])
  const start = Router.make({ routes: optional })
  type Screen = ReturnType<Effect.Success<typeof start>["snapshot"]>["screen"]
  expectTypeOf<Extract<Screen, { _tag: "Ready"; routeId: "price" }>["data"]>().toEqualTypeOf<number>()
  expectTypeOf<Extract<Screen, { _tag: "Ready"; routeId: "word" }>["data"]>().toEqualTypeOf<string>()
})

it("requires a layout type to expose its branch and accepts an explicitly empty one", () => {
  const shell = Route.define({ id: "shell", load: () => Effect.succeed(false) })
  const full = { path: "/", layout: shell, index: price }
  const hidden: { path: string; layout: typeof shell } = full
  // @ts-expect-error This declaration would omit the index descriptor from the tree's types.
  void (() => Route.tree([hidden]))
  const empty = Route.tree([{ path: "/", layout: shell, children: [] }])
  expect(Option.isSome(empty.mountedOf(shell))).toBe(true)
})

it("retains the loader and id declared when an application reuses its options", () => {
  const options = { id: "original" as const, load: () => Effect.succeed(42) }
  const original = Route.define(options)
  const reusable: { id: string; load: () => Effect.Effect<unknown> } = options
  reusable.id = "next"
  reusable.load = () => Effect.succeed("other")
  return Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: original }]) })
      yield* router.firstScreen
      const screen = router.snapshot().screen
      if (screen._tag !== "Ready") throw new Error("Expected the original route")
      expectTypeOf(screen.data).toEqualTypeOf<number>()
      expect(screen).toMatchObject({ routeId: "original", data: 42 })
    }).pipe(Effect.scoped, Effect.provide(platform)),
  )
})

it("rejects a tree assembled with another tree's mounted routes, even at runtime", async () => {
  const otherPrice = Route.define({ id: "price", load: () => Effect.succeed("42") })
  const other = Route.tree([{ path: "/", route: otherPrice }])
  const mixed = { ...tree, mounted: other.mounted }
  const result = await Effect.runPromiseExit(
    // @ts-expect-error Mounted nodes and their type evidence belong to the same Route.tree instance.
    Router.make({ routes: mixed }).pipe(Effect.scoped, Effect.provide(platform)),
  )
  expect(Exit.isFailure(result) && Cause.squash(result.cause)).toMatchObject({
    _tag: "InvalidDeclaration",
    reason: "not-a-tree",
  })
  // @ts-expect-error A copy has no mount tied to its loader and schemas.
  expect(() => Route.tree([{ path: "/", route: { ...price } }])).toThrow(
    expect.objectContaining({ _tag: "InvalidDeclaration", reason: "not-a-route" }),
  )
  const duplicate = Route.tree([
    { path: "/", route: price },
    { path: "/other", route: otherPrice },
  ])
  const failure = await Effect.runPromise(
    Effect.flip(Router.make({ routes: duplicate })).pipe(Effect.scoped, Effect.provide(platform)),
  )
  expect(failure).toMatchObject({ _tag: "InvalidRoutes", shared: ["price"] })
  expect(Object.isFrozen(tree.mounted)).toBe(true)
  expect(tree.mounted.every(Object.isFrozen)).toBe(true)
})

it("protects the published route, its data slot and the failure before observers run", () => {
  const data = { count: 0 }
  const denial = { reason: "closed" }
  const origin = Route.define({ id: "origin", load: () => Effect.succeed(data) })
  const target = Route.define({ id: "target", load: () => Effect.fail(denial) })
  const routes = Route.tree([
    { path: "/", route: origin },
    { path: "/target", route: target },
  ])
  return Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      const state = router.snapshot()
      const screen = state.screen
      if (screen._tag !== "Ready") throw new Error("Expected a ready origin")
      expect(Reflect.set(screen, "routeId", "target")).toBe(false)
      expect(Reflect.set(screen, "data", "changed")).toBe(false)
      expect(Reflect.set(screen.resources, "unowned", {})).toBe(false)
      expect(Reflect.set(state, "screen", {})).toBe(false)
      expect(screen.data).toBe(data)
      data.count++
      const writes: Array<boolean> = []
      const stop = router.subscribe((published) => {
        const link = published.linkFailure
        if (!link) return
        writes.push(
          Reflect.set(link.error, "error", 42),
          Reflect.set(link, "error", null),
          Reflect.set(published, "linkFailure", null),
        )
      })
      const error = yield* Effect.flip(router.navigate("/target"))
      stop()
      expect(writes.length).toBeGreaterThan(0)
      expect(writes.every((written) => !written)).toBe(true)
      expect(error._tag === "LoadFailed" && error.error).toBe(denial)
      expect(Object.isFrozen(data)).toBe(false)
      expect(Object.isFrozen(denial)).toBe(false)
    }).pipe(Effect.scoped, Effect.provide(platform)),
  )
})

it("settles each waiting navigation with its own publication after a newer failure", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const url = new URL("https://app.test/")
      const { identify } = yield* Matches.make
      const screens = yield* Screens.make(url, Option.map(yield* matchChain(rootsOf(tree), url), identify)).pipe(
        Effect.provide(ScreenNames.layer),
      )
      const operations = yield* Operations.make()
      const tokens: Array<string> = []
      const wait = (href: string) =>
        Effect.forkChild(
          Effect.flip(operations.awaitOperation(href, (token) => Effect.sync(() => void tokens.push(token)))),
          {
            startImmediately: true,
          },
        )
      const first = yield* wait("/first")
      const second = yield* wait("/second")
      const fail = (href: string, error: string | number) =>
        screens.publishFailure({
          linkFailure: { href, key: null, error: new LoadFailed({ routeId: "denied", error }) },
        })
      const older = yield* fail("/first", "first failed")
      const newer = yield* fail("/second", 2)
      expect(screens.now()).toBe(newer)
      yield* operations.settle(
        Navigation.RouterInfo.make({ token: Option.fromUndefinedOr(tokens[1]) }),
        Result.fail(newer),
      )
      yield* operations.settle(
        Navigation.RouterInfo.make({ token: Option.fromUndefinedOr(tokens[0]) }),
        Result.fail(older),
      )
      expect(yield* Fiber.join(first)).toBe(older)
      expect(yield* Fiber.join(second)).toBe(newer)
    }).pipe(Effect.scoped),
  ))
