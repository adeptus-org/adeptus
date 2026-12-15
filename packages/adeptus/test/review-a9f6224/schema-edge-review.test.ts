import { Cause, Effect, Exit, Layer, Option, Schema } from "effect"
import { expect, it } from "vitest"
import { LoadDefect, LoadFailed, Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

it("no debe aceptar una Cause que sea un número", () => {
  const decoded = Schema.decodeUnknownOption(LoadDefect)({ _tag: "LoadDefect", routeId: "r", cause: 42 })
  expect(Option.isNone(decoded)).toBe(true)
})

export function genericAnnotation() {
  // @ts-expect-error The constructor takes the payload its type parameter names.
  const bad: LoadFailed<number> = new LoadFailed<number>({ routeId: "r", error: "bad" })
  return bad
}

it("una anotación genérica de LoadFailed conserva el contrato de la construcción", () => {
  const good = new LoadFailed<number>({ routeId: "r", error: 7 })
  expect(typeof good.error).toBe("number")
})

it("una escritura de caché incompatible no debe romper una ruta persistida", async () => {
  class Count extends Query.Service<Count>()("review/Count", { success: Schema.Number, staleTime: "1 minute" }) {}
  const page = Route.define({ id: "r", query: () => Route.query(Count, {}), persist: true })
  const project = Count.keyOf({})!
  const observation = await Effect.runPromise(
    Effect.gen(function*() {
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const typed = page.cacheKey({ params: {}, url: new URL("https://example.test/") })
      if (Math.random() > 2) {
        // @ts-expect-error A plain string is no key: it says nothing of the value.
        yield* router.store.set(project, "incompatible")
        // @ts-expect-error The route's key says its value is a number.
        yield* router.store.set(typed, "incompatible")
      }
      // Past the types (a key made untyped on purpose): refused at run time.
      const write = yield* Effect.exit(router.store.set(Store.key(project, Schema.Unknown), "incompatible"))
      yield* Effect.yieldNow
      const screen = router.snapshot().screen
      if (screen._tag !== "Ready") return null
      const staticallyNumber: number = screen.data
      return { refused: Exit.isFailure(write) && Cause.hasDies(write.cause), data: typeof staticallyNumber }
    }).pipe(
      Effect.scoped,
      Effect.provide(Count.toLayer(() => Effect.succeed(7))),
      Effect.provide(Layer.merge(layerMemory, headless)),
      Effect.provide(Navigation.layerMemory("https://example.test/")),
    ),
  )
  expect(observation).toEqual({ refused: true, data: "number" })
})
