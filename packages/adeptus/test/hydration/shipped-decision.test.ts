// What a server's render shipped under a key is admitted or refused once for its render:
// a layout and its page that read the same key take the same decision, so a write made
// while the first was decoded is never overwritten by the second. A shipped failure
// follows the same rule: one decoded after a newer local value is not the screen.
import { Deferred, Effect, Fiber, Layer, Option, Schema, SchemaGetter } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { routerOf } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

// A decoder the test can hold: set to a barrier to suspend the next decode.
let hold: Option.Option<{ readonly entered: Deferred.Deferred<void>; readonly release: Deferred.Deferred<void> }> =
  Option.none()
const held = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((text) =>
      Option.match(hold, {
        onNone: () => Effect.succeed(text),
        onSome: ({ entered, release }) =>
          Effect.andThen(
            Effect.sync(() => {
              hold = Option.none()
            }),
            Effect.andThen(Deferred.succeed(entered, undefined), Effect.as(Deferred.await(release), text)),
          ),
      }),
    ),
    encode: SchemaGetter.transform((text) => text),
  }),
)

const fetches: Array<string> = []
const itemQ = Query.define("test/shipped-decision/item", {
  args: { slug: Schema.String },
  success: Schema.Struct({ name: held }),
  error: held,
  staleTime: "1 minute",
  fetch: ({ slug }) =>
    Effect.sync(() => {
      fetches.push(slug)
      return { name: `fetched ${slug}` }
    }),
})

const slug = Schema.Struct({ slug: Schema.String })
const frame = Route.define({ id: "frame", params: slug, query: ({ params }) => Route.query(itemQ, params) })
const page = Route.define({ id: "page", params: slug, query: ({ params }) => Route.query(itemQ, params) })
const tree = [{ path: "/i/:slug", layout: frame, index: page }] as const
const App = routerOf(tree)
const key = itemQ.keyOf({ slug: "a" })!

const shippedWith = (
  result: { readonly _tag: "Success"; readonly value: unknown } | { readonly _tag: "Failure"; readonly error: unknown },
) => ({
  identity: "",
  entries: [{ key, query: "test/shipped-decision/item", lifetime: { freshFor: 60_000, usableFor: null }, result }],
})

/** A router hydrating the shipped result, with a local write made while its first decode is held. */
const writtenWhileDecoded = (result: Parameters<typeof shippedWith>[0]) =>
  Effect.gen(function* () {
    const store = yield* Caches.make
    const memory = yield* Navigation.makeMemory("https://app.test/i/a")
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    hold = Option.some({ entered, release })
    const making = yield* Effect.forkChild(
      Router.make({ routes: App.tree, hydrate: shippedWith(result) }).pipe(
        Effect.provideService(Navigation.Navigation, memory.backend),
        Store.provide(store),
      ),
    )
    yield* Deferred.await(entered)
    // Another router over the same store has the network's newer answer.
    yield* store.adopt(key, { name: "written meanwhile" }, { lifetime: { freshFor: 60_000, usableFor: null } })
    yield* Deferred.succeed(release, undefined)
    const router = yield* Fiber.join(making)
    yield* router.firstScreen
    return { store, router }
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(headless, Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory)))),
  )

describe("an entry a layout and its page both read", () => {
  it.effect("refused once, because a write was made while it was decoded: refused for the page too", () =>
    Effect.gen(function* () {
      fetches.length = 0
      const { store, router } = yield* writtenWhileDecoded({ _tag: "Success", value: { name: "shipped" } })
      expect(Option.getOrNull(store.peek(key))?.data).toEqual({ name: "written meanwhile" })
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: { name: "written meanwhile" } })
    }),
  )

  it.effect("a shipped failure decoded after a newer local value: the screen draws the value", () =>
    Effect.gen(function* () {
      fetches.length = 0
      const { store, router } = yield* writtenWhileDecoded({ _tag: "Failure", error: "down" })
      expect(Option.getOrNull(store.peek(key))?.data).toEqual({ name: "written meanwhile" })
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: { name: "written meanwhile" } })
    }),
  )
})
