// From the Effect audit of 454e357: a visit written to the visit it was set on.
import { Deferred, Effect, Fiber, Layer, Schema, SchemaGetter } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"

it("drops a visit whose encoding ends after another address of its route is on display", () =>
  Effect.runPromise(Effect.gen(function*() {
    const encoding = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    // A visit schema whose encoding waits until it is told.
    const Tab = Schema.String.pipe(Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform((value: string) => value),
      encode: SchemaGetter.transformEffect((value: string) =>
        Effect.andThen(Deferred.succeed(encoding, undefined), Effect.as(Deferred.await(release), value))
      ),
    }))
    const page = Route.define("/p/:id", {
      id: "page",
      params: Schema.Struct({ id: Schema.String }),
      load: ({ params }) => Effect.succeed(params.id),
      visit: Schema.Struct({ tab: Tab }),
    })
    const memory = yield* Navigation.makeMemory("https://app.test/p/A")
    const router = yield* Router.make({ routes: [page] }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    const setting = yield* Effect.forkChild(router.setVisit(page, { tab: "notes" }))
    yield* Deferred.await(encoding)
    yield* router.navigate("/p/B")
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(setting)
    const screen = router.snapshot().screen
    expect(screen._tag === "Ready" && [screen.params.id, screen.visit]).toEqual(["B", null])
    expect(JSON.stringify(memory.state() ?? {})).not.toContain("notes")
  }).pipe(Effect.scoped, Effect.provide(Store.layerMemory))))
