import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer, Schema, SchemaGetter } from "effect"
import { Query } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"

const group = Query.tag("catalog", { id: Schema.Number })
const tags = [group({ id: 1 })]
const page = Store.key("page", Schema.String)
const options = { schema: Schema.String, lifetime: { freshFor: 60000, usableFor: 120000 } }

for (const [mode, layer] of [
  ["memory", Cache.memory],
  ["atomic", Cache.atomic(Cache.atomicMemory)],
  ["none", Cache.none],
] as const) {
  for (const change of ["group", "exact", "sibling"]) {
    for (const stage of ["pending", "stored", "encoding"]) {
      if (stage === "encoding" && mode === "none") continue
      it.effect(`${mode}: expire ${change} while tagged answer is ${stage}`, () =>
        Effect.gen(function* () {
          const store = yield* Effect.provide(Store.fromPorts, yield* Layer.build(Store.ports(layer)))
          const target = change === "group" ? group.all : group({ id: change === "exact" ? 1 : 2 })
          const pending = yield* store.reserve(page.name, { tags })
          const stale = change !== "sibling"
          if (stage === "stored") {
            yield* pending.adopt("old", options)
            const before = yield* store.version(page.name)
            yield* store.expire([target])
            expect((yield* store.version(page.name)) !== before).toBe(stale)
            return
          }
          if (stage === "pending") {
            yield* store.expire([target])
            expect(yield* pending.check).toBe(!stale)
            return
          }
          const paused = yield* Deferred.make<void>()
          const resume = yield* Deferred.make<void>()
          const schema = Schema.String.pipe(
            Schema.decodeTo(Schema.String, {
              decode: SchemaGetter.transform((s) => s),
              encode: SchemaGetter.transformEffect((s) =>
                Effect.as(Effect.andThen(Deferred.succeed(paused, undefined), Deferred.await(resume)), s),
              ),
            }),
          )
          const fiber = yield* Effect.forkChild(pending.adopt("old", { ...options, schema }))
          yield* Deferred.await(paused)
          yield* store.expire([target])
          yield* Deferred.succeed(resume, undefined)
          expect(yield* Fiber.join(fiber)).toBe(stale ? "Rejected" : "Stored")
        }),
      )
    }
  }
}
