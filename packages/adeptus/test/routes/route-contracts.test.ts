import { Boolean as Bool, Context, Effect, Layer, Schema, Scope, SubscriptionRef, Tracer } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Route, Router } from "../../src"
import type { ActionsOf, AnyRoute, ErrorOf, ReadServicesIn, ServicesIn, ServicesOf, TreeEntry } from "../../src"
import * as Navigation from "../../src/navigation"
import type { GivesOf } from "../../src/core/route/Route"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Permission extends Context.Service<Permission, boolean>()("test/route-contracts/Permission") {}
class Locale extends Context.Service<Locale, string>()("test/route-contracts/Locale") {}

it.each([true, false])("only subtracts services guaranteed by every possible parent layout (%s)", (restricted) => {
  const localized = Route.define({
    id: "localized",
    load: () => Effect.void,
    provides: Layer.succeed(Locale, "es"),
  })
  const authorized = Route.define({
    id: "authorized",
    load: () => Effect.void,
    provides: Layer.merge(Layer.succeed(Locale, "es"), Layer.succeed(Permission, true)),
  })
  const leaf = Route.define({
    id: "leaf",
    guard: () => Effect.asVoid(Locale),
    load: () => Effect.all([Locale, Permission]),
  })
  const entries = [{ path: "/", layout: restricted ? authorized : localized, index: leaf }] as const
  expectTypeOf<ServicesIn<typeof entries>>().toEqualTypeOf<Permission>()
  expectTypeOf<ReadServicesIn<typeof entries>>().toBeNever()
  const tree = Route.tree(entries)
  return Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({ routes: tree })
      yield* router.firstScreen
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: ["es", restricted] })
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(Permission, false),
          layerMemory,
          headless,
          Navigation.layerMemory("https://app.test/"),
        ),
      ),
    ),
  )
})

it("keeps the requirements of an erased route unknown", () => {
  expectTypeOf<ServicesOf<AnyRoute>>().toBeUnknown()
  expectTypeOf<ServicesIn<ReadonlyArray<TreeEntry>>>().toBeUnknown()
  expectTypeOf<ReadServicesIn<ReadonlyArray<TreeEntry>>>().toBeUnknown()
})

it("retains the declared guard implementation after the caller edits the options", () => {
  const options = {
    id: "guard",
    guard: (): Effect.Effect<void, string> => Effect.void,
    provides: Layer.succeed(Locale, "original"),
    load: () => Effect.service(Locale),
  }
  const route = Route.define(options)
  options.guard = () => Effect.fail("changed")
  return Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) })
      yield* router.firstScreen
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "original" })
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/"))),
    ),
  )
})

it("retains the action and its run callback chosen by the route", () => {
  const specification = { run: () => Effect.succeed(42) }
  let replace = () => {}
  const route = Route.define({
    id: "actions",
    load: () => Effect.void,
    actions: ({ action }) => {
      const chosen = action(specification)
      const other = action({ run: () => Effect.succeed("different") })
      const entries = { first: chosen, second: chosen }
      const editable: { first: typeof chosen | typeof other } = entries
      replace = () => {
        editable.first = other
      }
      return entries
    },
  })
  replace()
  const editable: { run: () => Effect.Effect<string | number> } = specification
  editable.run = () => Effect.succeed("changed")
  return Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) })
      for (const intent of ["first", "second"]) {
        const fields = new FormData()
        fields.set("intent", intent)
        expect(yield* router.submit("/", fields)).toBe(42)
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/"))),
    ),
  )
})

it("retains possible index and child requirements and omits fiber-local Layer outputs", () => {
  const layout = Route.define({
    id: "layout",
    provides: Layer.effectContext(Effect.context<Scope.Scope | Tracer.ParentSpan>()),
    load: () => Effect.void,
  })
  const leaf = Route.define({ id: "leaf", load: () => Effect.service(Permission) })
  type Index = { path: string; layout: typeof layout; index?: typeof leaf }
  type Children = {
    path: string
    layout: typeof layout
    children?: ReadonlyArray<{ path: string; route: typeof leaf }>
  }
  expectTypeOf<GivesOf<typeof layout>>().toBeNever()
  expectTypeOf<ServicesIn<ReadonlyArray<Index>>>().toEqualTypeOf<Permission | Tracer.ParentSpan>()
  expectTypeOf<ReadServicesIn<ReadonlyArray<Children>>>().toEqualTypeOf<Tracer.ParentSpan>()
})

const guard = () =>
  Effect.gen(function* () {
    const permission = yield* Permission
    yield* Effect.when(Effect.fail<"denied">("denied"), Effect.succeed(!permission))
  })

const home = Route.define({ id: "home", load: () => Effect.succeed(0) })
const editable = Route.define({
  id: "editable",
  params: Schema.Struct({ id: Schema.String }),
  load: () => Effect.succeed(0),
  actions: ({ action }) => ({
    save: action({ run: ({ params }) => Effect.succeed(params.id.toUpperCase()) }),
  }),
})

export function rejectedContracts(foreign: ActionsOf<typeof editable>["save"]) {
  const raw = {
    id: "raw",
    load: () => Effect.succeed(0),
    actions: () => ({ save: { run: ({ input }: { input: number }) => Effect.succeed(input.toFixed()) } }),
  }
  // @ts-expect-error Only an action constructed with its input decoder can be dispatched.
  Route.define(raw)
  const borrowed = {
    id: "foreign",
    load: () => Effect.succeed(0),
    actions: () => ({ save: foreign }),
  }
  // @ts-expect-error The save action needs a decoded id that this route cannot provide.
  Route.define(borrowed)
  const routes = Route.tree([{ path: "/", route: home }])
  // @ts-expect-error Only the server's internal constructor can use prepared branch contexts.
  Router.make({ routes, given: new Map() })
}

it("carries guard dependencies and failures through a route that provides no services", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const errors: Array<number | "denied"> = []
      const denied = Route.define({
        id: "denied",
        guard,
        load: () => Effect.fail(5),
        onLoadError: (error) => {
          expectTypeOf(error).toEqualTypeOf<number | "denied">()
          errors.push(error)
          return "origin"
        },
      })
      expectTypeOf<ServicesOf<typeof denied>>().toEqualTypeOf<Permission>()
      expectTypeOf<ErrorOf<typeof denied>>().toEqualTypeOf<number | "denied">()
      const routes = Route.tree([
        { path: "/", route: home },
        { path: "/denied", route: denied },
      ])
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      expect(yield* router.state).toBe(router.snapshot())
      expect(SubscriptionRef.isSubscriptionRef(router.state)).toBe(false)
      yield* Effect.ignore(router.navigate("/denied"))
      expect(errors).toEqual(["denied"])
      expect((yield* router.state).screen.routeId).toBe("home")
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(Permission, false),
          layerMemory,
          headless,
          Navigation.layerMemory("https://app.test/"),
        ),
      ),
    ),
  ))

it("retains the Layer factory chosen at declaration time", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const options = {
        id: "localized",
        provides: () => Layer.succeed(Locale, "es"),
        load: () => Effect.map(Locale, (locale) => locale),
      }
      const route = Route.define(options)
      options.provides = () => Layer.succeed(Locale, "fr")
      expectTypeOf<ServicesOf<typeof route>>().toBeNever()
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) })
      yield* router.firstScreen
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "es" })
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/"))),
    ),
  ))

it.each([true, false])("only counts services provided by every possible Layer (%s)", (both) => {
  const locale = Layer.succeed(Locale, "es")
  const permission = Layer.succeed(Permission, true)
  const combined = Layer.merge(locale, permission)
  const readBoth = () => Effect.all([Locale, Permission])
  const either = both ? locale : permission
  const mixed = Route.define({ id: "mixed", provides: either, load: readBoth })
  expectTypeOf<ServicesOf<typeof mixed>>().toEqualTypeOf<Locale | Permission>()
  const overlapping = Route.define({ id: "overlap", provides: both ? combined : locale, load: readBoth })
  expectTypeOf<ServicesOf<typeof overlapping>>().toEqualTypeOf<Permission>()
  const early = Route.define({ id: "early", guard, provides: permission, load: () => Effect.void })
  expectTypeOf<ServicesOf<typeof early>>().toEqualTypeOf<Permission>()
  const factory = Route.define({
    id: "factory",
    provides: () => Bool.match(both, { onTrue: () => combined, onFalse: () => permission }),
    load: readBoth,
  })
  expectTypeOf<ServicesOf<typeof factory>>().toEqualTypeOf<Locale>()
  const dynamic = Route.define({ id: "dynamic", provides: both ? combined : Layer.empty, load: readBoth })
  expectTypeOf<ServicesOf<typeof dynamic>>().toEqualTypeOf<Locale | Permission>()
  return Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: mixed }]) })
      yield* router.firstScreen
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: both ? ["es", false] : ["default", true] })
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(Locale, "default"),
          Layer.succeed(Permission, false),
          layerMemory,
          headless,
          Navigation.layerMemory("https://app.test/"),
        ),
      ),
    ),
  )
})
