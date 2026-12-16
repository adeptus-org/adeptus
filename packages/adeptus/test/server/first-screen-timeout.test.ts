// A blocking loader cannot hold a document's connection and services forever.
import { Effect, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it, vi } from "@effect/vitest"
import { Route } from "../../src"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import { parseHTML } from "../support/html"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

const started = vi.fn()
const interrupted = vi.fn()
const slow = Route.define({
  id: "slow",
  load: {
    success: Schema.String,
    run: () =>
      Effect.andThen(Effect.sync(started), Effect.as(Effect.never, "late")).pipe(
        Effect.onInterrupt(() => Effect.sync(interrupted)),
      ),
  },
  ssr: true,
})
const text = (document: Document, value: string) => document.createTextNode(value)
const app = WebRouter.define({
  router: routerOf([{ path: "/slow", route: slow }]),
  pages: { slow: { views: { ready: (props) => text(props.document, props.data) } } },
})
const shell = DocumentShell.layerDom({
  template: `<!doctype html><html><body><main></main></body></html>`,
  parse: (html) => parseHTML(html),
})

/** Lets the other fibers run until `done` holds: the test's own clock does not move. */
const settled = (done: () => boolean) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < 1_000 && !done(); turn++) yield* Effect.yieldNow
    return done()
  })

// The deadline is on the app's clock: the test moves it once the loader has started, so a
// busy machine neither misses the start nor stretches the wait.
it.effect("answers 504 when the first screen misses its deadline, and releases the request", () =>
  Effect.gen(function* () {
    const released = vi.fn()
    const handle = served(
      ServerRouter.handler(app, {
        firstScreenTimeout: "300 millis",
        requestLayer: () => Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(released))),
      }),
      shell,
    )
    const response = yield* Effect.gen(function* () {
      const answer = yield* Effect.forkChild(handle(new Request("https://app.test/slow")))
      expect(yield* settled(() => started.mock.calls.length > 0)).toBe(true)
      yield* TestClock.adjust("299 millis")
      expect(answer.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust("1 millis")
      return yield* Fiber.join(answer)
    }).pipe(Effect.provide(Layer.merge(layerMemory, headless)))
    expect(response.status).toBe(504)
    expect(started).toHaveBeenCalledOnce()
    // The store interrupts its loads without waiting for them to unwind.
    yield* Effect.promise(() => vi.waitFor(() => expect(interrupted).toHaveBeenCalled(), { timeout: 5_000 }))
    yield* Effect.promise(() => vi.waitFor(() => expect(released).toHaveBeenCalledOnce(), { timeout: 5_000 }))
  }),
)
