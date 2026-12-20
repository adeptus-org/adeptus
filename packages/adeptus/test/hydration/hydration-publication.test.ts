import { Context, Deferred, Effect, Fiber, Layer, Option, Schema, SchemaGetter, Stream } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import * as Navigation from "../../src/navigation"
import { headless } from "../support/headless"

const layer = Store.layer.pipe(Layer.provideMerge(Store.ports(Cache.memory)))
const platform = Layer.mergeAll(headless, layer, Navigation.layerMemory("https://app.test/"))
for (const change of ["adopt", "revoke", "set", "none"])
  for (const delay of [false, true]) {
    it.effect(`a buffered SSR frame respects ${change} before binding (collection: ${delay})`, () =>
      Effect.gen(function* () {
        const store = yield* Store.Store
        const started = yield* Deferred.make<void>()
        const resume = yield* Deferred.make<void>()
        const cover = Query.define("test/audit/cover", {
          success: Schema.String,
          fetch: () => Effect.succeed("client"),
        })
        const key = yield* cover.keyOfEffect({})
        const query = cover.definition.name
        const page = Route.define({
          id: "books",
          load: () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(started, undefined)
              yield* Deferred.await(resume)
              return "books"
            }),
          resources: () => ({ cover: Route.query(cover, {}) }),
        })
        const lifetime = { freshFor: 3600000, usableFor: null }
        const router = yield* Router.make({
          routes: Route.tree([{ path: "/", route: page }]),
          hydrate: {
            identity: "",
            render: "books",
            entries: [],
            pending: [{ key, query }],
            late: Stream.make({
              identity: "",
              render: "books",
              entry: { key, query, lifetime, result: { _tag: "Success", value: "server" } },
            }),
          },
        })
        yield* Deferred.await(started)
        expect(yield* store.version(key)).toBe("")
        if (change === "adopt") expect(yield* store.adopt(key, "NEW", { lifetime, schema: Schema.String })).toBe(true)
        if (change === "revoke") expect(yield* (yield* store.reserve(key)).revoke()).toBe(true)
        if (change === "set") expect(yield* store.mutations.set(Store.key(key, Schema.String), "NEW")).toBe(true)
        const before = yield* store.version(key)
        if (delay) yield* TestClock.adjust("6 minutes")
        expect(yield* store.version(key)).toBe(before)
        yield* Deferred.succeed(resume, undefined)
        yield* router.firstScreen
        yield* TestClock.adjust("1 millis")
        const screen = router.snapshot().screen
        const answer = screen._tag === "Ready" ? screen.resources.cover : screen._tag
        if (change !== "none")
          expect(answer).toMatchObject({ _tag: "Ready", value: expect.stringMatching(/^(NEW|client)$/) })
        else expect(answer).toMatchObject({ value: "server" })
      }).pipe(Effect.scoped, Effect.provide(platform)),
    )
  }

for (const cause of ["tag", "key", "unrelated"]) {
  it.effect(`a remote ${cause} expiry while encoding the first screen`, () =>
    Effect.gen(function* () {
      const backend = Context.get(yield* Layer.build(Cache.atomicMemory), Cache.AtomicStorage)
      const storage = Cache.atomic(Layer.succeed(Cache.AtomicStorage, backend))
      const otherPorts = yield* Layer.build(Store.ports(storage))
      const other = yield* Effect.provide(Store.fromPorts, otherPorts)
      const encoding = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const familyTag = Query.tag("catalog")
      const schema = Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform((s) => s),
          encode: SchemaGetter.transformEffect((s) =>
            Effect.as(Effect.andThen(Deferred.succeed(encoding, undefined), Deferred.await(resume)), s),
          ),
        }),
      )
      const count = Query.define("qa/count", {
        success: schema,
        tags: () => [familyTag],
        fetch: () => Effect.succeed("client"),
      })
      const key = yield* count.keyOfEffect({})
      const page = Route.define({ id: "page", query: () => Route.query(count, {}) })
      const routerEffect = Router.make({
        routes: Route.tree([{ path: "/", route: page }]),
        hydrate: {
          identity: "",
          entries: [],
          initialData: [
            {
              key,
              query: count.definition.name,
              value: "shipped",
              storable: true,
              lifetime: { freshFor: 60000, usableFor: null },
            },
          ],
        },
      })
      yield* Effect.gen(function* () {
        const routerFiber = yield* Effect.forkChild(routerEffect)
        yield* Deferred.await(encoding)
        expect(
          Option.isSome(yield* other.mutations.expire([cause === "tag" ? familyTag : cause === "key" ? key : "other"])),
        ).toBe(true)
        yield* Deferred.succeed(resume, undefined)
        const router = yield* Fiber.join(routerFiber)
        yield* router.firstScreen
        const screen = router.snapshot().screen
        expect(screen).toMatchObject({ data: cause === "unrelated" ? "shipped" : "client" })
      }).pipe(
        Effect.provide(Layer.mergeAll(Store.ports(storage), headless, Navigation.layerMemory("https://app.test/"))),
      )
    }),
  )
}
