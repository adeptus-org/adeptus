// A resource of a route that keeps what it shows, whose answer becomes `no-store`: the
// history entry lets go of the copy it kept, as the store lets go of it.
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { tagOf } from "../../src/core/query/Key"
import * as Navigation from "../../src/navigation"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

/** What a history entry keeps of the resources it was drawn with, as far as this test reads it. */
const EntryResources = Schema.Struct({
  adeptus: Schema.optional(Schema.Struct({ resources: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)) })),
})

describe("a kept resource whose answer becomes no-store", () => {
  it("is drawn, and its entry's snapshot goes", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
          const server = { value: "v1", cacheControl: "private, max-age=60" }
          const note = Query.define("test/no-store-resource/note", {
            args: {},
            success: Schema.String,
            freshness: "http",
            fetch: (_, ctx) =>
              Effect.sync(() => {
                ctx.respond(new Headers({ "cache-control": server.cacheControl }))
                return server.value
              }),
          })
          const page = Route.define({
            id: "page",
            load: () => Effect.succeed("page"),
            resources: () => ({ note: Route.query(note, {}) }),
            persist: true,
          })
          const memory = yield* Navigation.makeMemory("https://app.test/")
          const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(
            Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
          )
          yield* Effect.sleep("20 millis")
          const kept = () =>
            Schema.decodeUnknownSync(EntryResources)(memory.backend.currentState())["adeptus"]?.resources ?? {}
          expect(kept()).toHaveProperty("note")
          server.value = "v2"
          server.cacheControl = "private, no-store"
          yield* router.store.expire([tagOf("test/no-store-resource/note")])
          yield* Effect.sleep("20 millis")
          expect(router.snapshot().screen).toMatchObject({
            _tag: "Ready",
            resources: { note: { _tag: "Ready", value: "v2" } },
          })
          expect(kept()).not.toHaveProperty("note")
        }),
      ).pipe(
        Effect.provide(
          storeLayer.pipe(
            Layer.provideMerge(KeyValueStore.layerMemory),
            Layer.merge(headless),
            Layer.provideMerge(TestClock.layer()),
          ),
        ),
      ),
    ))
})
