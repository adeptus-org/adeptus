import { Cause, Deferred, Effect, Exit, Layer, Option, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import { RegionId, regionAttributes, ViewRenderer } from "../../src/renderer"
import { renderer as templateRenderer } from "../../src/renderer/template"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import { parseHTML } from "../support/html"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"

const template = '<html><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>'
const url = "https://renderer.test/"
const title = Query.define("server-view/title", { success: Schema.String, fetch: () => Effect.succeed("Inventory") })

it("interrupts an asynchronous view renderer when its request aborts before the first byte", async () => {
  const route = Route.define({ id: "inventory", query: () => Route.query(title, {}) })
  const app = WebRouter.define({
    router: routerOf([{ path: "/", route }]),
    pages: { inventory: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
  })
  const started = Promise.withResolvers<void>()
  const stopped = Promise.withResolvers<void>()
  const renderer = Layer.succeed(ViewRenderer, {
    ...templateRenderer,
    render: () =>
      Effect.gen(function* () {
        started.resolve()
        return yield* Effect.never
      }).pipe(Effect.onInterrupt(() => Effect.sync(() => stopped.resolve()))),
  })
  const controller = new AbortController()
  const request = new Request(url, { signal: controller.signal })
  const result = Effect.runPromiseExit(
    Effect.provide(
      served(
        ServerRouter.handler(app, { cache: testCache }),
        DocumentShell.layer(template),
      )(request).pipe(Effect.provide(renderer)),
      headless,
    ),
  )
  await started.promise
  controller.abort()
  await stopped.promise
  const exit = await result
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
})

it("round-trips renderer-selected region ids as HTML attributes on late patches", async () => {
  const gate = Effect.runSync(Deferred.make<void>())
  const quantity = Query.define("server-view/quantity", {
    success: Schema.Int,
    fetch: () => Effect.as(Deferred.await(gate), 4),
  })
  const route = Route.define({
    id: "inventory",
    query: () => Route.query(title, {}),
    resources: () => ({ quantity: Route.query(quantity, {}) }),
  })
  const app = WebRouter.define({
    router: routerOf([{ path: "/", route }]),
    pages: { inventory: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
  })
  const id = RegionId.make('Quantity "Q&A"')
  let released = false
  const renderer = Layer.succeed(ViewRenderer, {
    ...templateRenderer,
    render: (_view, _input, target) =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            released = true
          }),
        )
        const region = regionAttributes(Option.some(target.render), id, "Loading")
        const { document } = parseHTML("<p>Inventory</p>")
        const placeholder = document.querySelector("p")!
        for (const [name, value] of Object.entries(region)) placeholder.setAttribute(name, value)
        return Option.some({
          html: placeholder.outerHTML,
          regions: [
            { name: "quantity", id, html: () => Effect.sync(() => (released ? "released too soon" : "4 units")) },
          ],
        })
      }),
  })
  const response = await Effect.runPromise(
    Effect.provide(
      served(
        ServerRouter.handler(app, { cache: testCache }),
        DocumentShell.layer(template),
      )(new Request(url)).pipe(Effect.provide(renderer)),
      headless,
    ),
  )
  expect(released).toBe(false)
  const text = response.text()
  await Effect.runPromise(Deferred.succeed(gate, undefined))
  const { document } = parseHTML(await text)
  expect(released).toBe(true)
  const placeholder = document.querySelector("[data-router-region]")
  expect(placeholder?.getAttribute("data-router-region")).toBe(id)
  const patch = document.querySelector<HTMLTemplateElement>("template[data-router-patch]")
  expect(patch?.getAttribute("data-router-patch")).toBe(id)
  expect(patch?.getAttribute("data-router-render")).toBe(placeholder?.getAttribute("data-router-render"))
  expect(placeholder?.getAttribute("data-router-state")).toBe("Loading")
  expect(patch?.content.textContent).toBe("4 units")
})
