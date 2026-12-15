// A blocking loader cannot hold a document's connection and services forever.
import { Effect, Layer, Schema } from "effect"
import { expect, it, vi } from "vitest"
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
  load: () =>
    Effect.andThen(Effect.sync(started), Effect.as(Effect.never, "late")).pipe(
      Effect.onInterrupt(() => Effect.sync(interrupted)),
    ),
  ssr: true,
  dataSchema: Schema.String,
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

it("answers 504 when the first screen misses its deadline, and releases the request", async () => {
  const released = vi.fn()
  const handle = served(
    ServerRouter.handler(app, {
      firstScreenTimeout: "300 millis",
      requestLayer: () => Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(released))),
    }),
    shell,
  )
  const response = await Effect.runPromise(
    handle(new Request("https://app.test/slow")).pipe(Effect.provide(Layer.merge(layerMemory, headless))),
  )
  expect(response.status).toBe(504)
  expect(started).toHaveBeenCalledOnce()
  // The store interrupts its loads without waiting for them to unwind.
  await vi.waitFor(() => expect(interrupted).toHaveBeenCalled())
  expect(released).toHaveBeenCalledOnce()
})
