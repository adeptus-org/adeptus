// @vitest-environment happy-dom
// Failures nobody waited for were dropped without a word. effect 4 does not log the
// failure of a fiber nobody observes, and `Effect.ignore` says nothing unless asked:
// each is logged now.
import { Deferred, Effect, Exit, Layer, Logger, Schema, Scope, Stream, Option } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { expect, it } from "@effect/vitest"
import { Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import * as Caches from "../../src/cache"
import { layerMemory } from "../support/defaults"
import { drawsNothing, headless } from "../support/headless"

/** A logger that keeps each line as `Level: message`, and the Layer that installs it. */
const capturing = () => {
  const logged: Array<string> = []
  const capture = Logger.make(({ message, logLevel }) => {
    logged.push(`${logLevel}: ${Array.isArray(message) ? message.map(String).join(" ") : String(message)}`)
  })
  return { logged, layer: Logger.layer([capture]) }
}

it.effect("a storage that refuses a write is said in the log, and memory keeps the value", () => {
  const { logged, layer } = capturing()
  return Effect.gen(function* () {
    const kv = yield* KeyValueStore.KeyValueStore
    const full = KeyValueStore.KeyValueStore.of({
      ...kv,
      set: (key) =>
        Effect.fail(new KeyValueStore.KeyValueStoreError({ message: "quota exceeded", method: "set", key })),
    })
    const store = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, full))
    const counter = Store.key("counter", Schema.Number)
    yield* store.read(counter.name, {
      staleMillis: 60_000,
      force: false,
      schema: Schema.Number,
      load: Effect.succeed(1),
    })
    expect(Option.getOrNull(store.peek(counter.name))?.data).toBe(1)
    expect(
      logged.some(
        (line) => line.startsWith("Warn:") && line.includes("A key's version could not be written to the storage"),
      ),
    ).toBe(true)
  }).pipe(
    Effect.provide(Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory))),
    Effect.provide(layer),
  )
})

it.live("a load behind a screen that fails is said in the log, and the screen stays", () => {
  const { logged, layer } = capturing()
  return Effect.provide(
    Effect.gen(function* () {
      let loads = 0
      const page = Route.define({
        id: "page",
        load: {
          staleTime: "1 minute",
          run: () => Effect.suspend(() => (++loads === 1 ? Effect.succeed("first") : Effect.fail("offline"))),
        },
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      yield* router.store.expire([page.cacheKey({ params: {}, url: new URL("https://example.test/") }).name])
      yield* Effect.promise(() =>
        expect
          .poll(() =>
            logged.some(
              (line) =>
                line.startsWith("Warn:") && line.includes("A screen's data could not be loaded again behind it"),
            ),
          )
          .toBe(true),
      )
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "first" })
    }).pipe(
      Effect.provide(Layer.merge(layerMemory, Navigation.layerMemory("https://example.test/"))),
      Effect.provide(layer),
    ),
    headless,
  )
})

it.live("a session whose stream of identities breaks is logged, not lost with its fiber", () => {
  const { logged, layer } = capturing()
  return Effect.gen(function* () {
    const page = Route.define({ id: "page", load: () => Effect.succeed("data") })
    const broken = Layer.succeed(Session.SessionIdentity, {
      current: Effect.succeed("alice"),
      changes: Stream.die(new Error("the session's stream broke")),
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(Effect.provide(broken))
    yield* router.firstScreen
    yield* Effect.promise(() =>
      expect
        .poll(() =>
          logged.some(
            (line) => line.startsWith("Error:") && line.includes("The session's identity is no longer followed"),
          ),
        )
        .toBe(true),
    )
  }).pipe(
    Effect.provide(Layer.mergeAll(layerMemory, Navigation.layerMemory("https://example.test/"), drawsNothing)),
    Effect.provide(layer),
  )
})

it.live("what a view asks of the cache and fails is logged", () => {
  const { logged, layer } = capturing()
  return Effect.provide(
    Effect.gen(function* () {
      const asked = yield* Deferred.make<void>()
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const host = document.createElement("main")
      const scope = yield* Scope.make()
      yield* Layer.buildWithScope(
        WebRouter.layer(
          WebRouter.define({
            router: routerOf([{ path: "/", route: home }]),
            pages: {
              home: {
                views: {
                  ready: (props) => {
                    props.store.update(props.dataKey, () => {
                      throw new Error("the change broke")
                    })
                    Effect.runSync(Deferred.succeed(asked, undefined))
                    return document.createTextNode(props.data)
                  },
                },
              },
            },
          }),
          { root: host },
        ).pipe(
          Layer.provide(
            WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
          ),
        ),
        scope,
      )
      yield* Deferred.await(asked)
      yield* Effect.promise(() =>
        expect
          .poll(() =>
            logged.some((line) => line.startsWith("Error:") && line.includes("A view's change to the cache failed")),
          )
          .toBe(true),
      )
      yield* Scope.close(scope, Exit.void)
    }).pipe(Effect.provide(layer)),
    headless,
  )
})

it.effect("warns once for an intent-less POST to an action page while preserving loader submissions", () => {
  const { logged, layer } = capturing()
  return Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const form = new FormData()
    form.set("body", "private message")
    const reads: Array<unknown> = []
    const load = ({ formData }: { formData: FormData | null }) =>
      Effect.sync(() => {
        reads.push(formData?.get("body"))
      })
    const plain = Route.define({ id: "plain", load })
    const edit = Route.define({
      id: "edit",
      load,
      actions: ({ action }) => ({ save: action({ run: () => Effect.die("unexpected action") }) }),
    })
    const router = yield* Router.make({
      routes: Route.tree([
        { path: "/", route: plain },
        { path: "/edit", route: edit },
      ]),
    }).pipe(
      Effect.provideService(Navigation.Navigation, {
        ...memory.backend,
        listen: (handler) =>
          memory.backend.listen({
            ...handler,
            decide: (request) => handler.decide({ ...request, formData: Option.some(form) }),
          }),
      }),
    )
    yield* router.firstScreen
    yield* router.navigate("/edit")
    yield* router.navigate("/")
    expect(reads.filter((value) => value === "private message")).toHaveLength(2)
    const warnings = logged.filter((line) => line.includes("intent"))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("page.intent")
    expect(warnings[0]).not.toContain("private message")
  }).pipe(Effect.provide(Layer.mergeAll(layerMemory, headless, layer)))
})
