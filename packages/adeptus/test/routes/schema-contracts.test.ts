import { Cause, Context, Effect, Exit, Layer, Option, Schema, SchemaGetter } from "effect"
import { expect, expectTypeOf, it } from "@effect/vitest"
import { ActionFailed, LoadDefect, LoadFailed, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { match, rootsOf } from "../../src/core/route/Route"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

// Schema contracts at the edges of routes, forms and errors. Where a type promised
// more than it held, the case is now a type error, kept as one.

const asyncText = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((s) => Effect.as(Effect.sleep("1 millis"), s)),
    encode: SchemaGetter.transform((s) => s),
  }),
)

it.live("accepts a legitimate asynchronous param decoder just as effectful decode does", () =>
  Effect.gen(function* () {
    const params = Schema.Struct({ value: asyncText })
    const route = Route.define({ id: "a", params, load: ({ params }) => Effect.succeed(params.value) })
    expect(yield* Schema.decodeUnknownEffect(params)({ value: "abc" })).toEqual({ value: "abc" })
    // Adapted: matching is an Effect now, since a params schema may be asynchronous.
    expect(
      Option.getOrNull(yield* match(rootsOf(Route.tree([{ path: "/:value", route }])), new URL("https://app.test/abc")))
        ?.params,
    ).toEqual({ value: "abc" })
    // And the router waits for it before the loader runs.
    const screen = yield* Effect.gen(function* () {
      const router = yield* Router.make({ routes: Route.tree([{ path: "/:value", route }]) })
      yield* router.firstScreen
      return router.snapshot().screen
    }).pipe(Effect.provide(Layer.mergeAll(Navigation.layerMemory("https://app.test/abc"), layerMemory, headless)))
    expect(screen._tag === "Ready" && screen.data).toBe("abc")
  }),
)

it.live("settles a POST that uses a valid asynchronous field decoder", () =>
  Effect.gen(function* () {
    const page = Route.define({
      id: "p",
      load: () => Effect.succeed(0),
      actions: ({ action }) => ({
        save: action({ input: Schema.Struct({ text: asyncText }), run: ({ input }) => Effect.succeed(input.text) }),
      }),
    })
    const program = Effect.gen(function* () {
      const backend = yield* Navigation.makeMemory("https://app.test/")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(
        Effect.provide(Layer.succeed(Navigation.Navigation, backend.backend)),
      )
      const form = new FormData()
      form.set("intent", "save")
      form.set("text", "abc")
      const exit = yield* Effect.exit(router.submit("/", form))
      return {
        value: Exit.isSuccess(exit) ? exit.value : Cause.pretty(exit.cause),
        status: router.snapshot().actions["/#save"]?.status,
      }
    })
    const observation = yield* Effect.scoped(program).pipe(Effect.provide(Layer.merge(layerMemory, headless)))
    expect(observation).toEqual({ value: "abc", status: "done" })
  }),
)

it("a decoded LoadDefect contains an actual Effect Cause", () => {
  const invalid = Schema.decodeUnknownOption(LoadDefect)({ _tag: "LoadDefect", routeId: "p", cause: "off disk" })
  expect(Option.isNone(invalid) || Cause.isCause(invalid.value.cause)).toBe(true)
})

export function fabricatedPayloads() {
  // @ts-expect-error The payload is the type parameter's: 42 is no { message: string }.
  const load = new LoadFailed<{ message: string }>({ routeId: "p", error: 42 })
  // @ts-expect-error The same for an action's failure.
  const action = new ActionFailed<{ message: string }>({ intent: "save", error: 42 })
  return [load, action]
}

it("the generic construction of a LoadFailed keeps a typed payload", () => {
  const failure = new LoadFailed<{ message: string }>({ routeId: "p", error: { message: "no" } })
  expectTypeOf(failure.error.message).toEqualTypeOf<string>()
  expect(typeof failure.error.message).toBe("string")
})

it("the generic construction of an ActionFailed keeps a typed payload", () => {
  const failure = new ActionFailed<{ message: string }>({ intent: "save", error: { message: "no" } })
  expectTypeOf(failure.error.message).toEqualTypeOf<string>()
  expect(typeof failure.error.message).toBe("string")
})

export function noSchemaActionClaimsANumber() {
  return Route.define({
    id: "p",
    load: () => Effect.succeed(0),
    actions: ({ action }) => ({
      save: action({
        // @ts-expect-error Without a schema the input is the form's fields, strings.
        run: ({ input }: { input: { amount: number } }) => Effect.succeed(input.amount.toFixed(0)),
      }),
    }),
  })
}

it.effect("a no-schema action receives the form's fields, as strings", () =>
  Effect.gen(function* () {
    const page = Route.define({
      id: "p",
      load: () => Effect.succeed(0),
      actions: ({ action }) => ({
        save: action({
          run: ({ input }) => {
            expectTypeOf(input).toEqualTypeOf<{ readonly [x: string]: string }>()
            return Effect.succeed(input.amount)
          },
        }),
      }),
    })
    const program = Effect.gen(function* () {
      const backend = yield* Navigation.makeMemory("https://app.test/")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(
        Effect.provide(Layer.succeed(Navigation.Navigation, backend.backend)),
      )
      const form = new FormData()
      form.set("intent", "save")
      form.set("amount", "42")
      return yield* router.submit("/", form)
    })
    expect(yield* Effect.scoped(program).pipe(Effect.provide(Layer.merge(layerMemory, headless)))).toBe("42")
  }),
)

class Extra extends Context.Service<Extra, { s: string }>()("Extra") {}
const servicesNeeded = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((s) => Effect.as(Extra, s)),
    encode: SchemaGetter.transform((s) => s),
  }),
)
export function rejectsContext() {
  // @ts-expect-error This contract accepts no decoding or encoding services.
  Route.define("/:id", { id: "services", params: Schema.Struct({ id: servicesNeeded }), load: () => Effect.void })
}

it("decoding the exported error schema gives an unknown payload, not any", () => {
  const parsed = Schema.decodeUnknownSync(LoadFailed)({ _tag: "LoadFailed", routeId: "a", error: 42 })
  expectTypeOf(parsed.error).toBeUnknown()
  // @ts-expect-error What was decoded is unknown until the app narrows it.
  const message: string = parsed.error.message
  expect(message).toBeUndefined()
})
