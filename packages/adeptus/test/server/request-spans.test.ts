// Each request is served in a span of its kind, with its method and path and never its
// query, and an action's stages are spans under it: what a tracer the app provides sees.
import { Effect, Layer, Schema, Tracer } from "effect"
import { expect, it } from "vitest"
import { FormAction } from "../../src"
import { createServerEntry, ServerActions } from "../../src/server"
import { App, Page } from "../../src/web"

const save = FormAction.define({
  input: Schema.Struct({ title: Schema.String }),
  success: Schema.String,
  error: Schema.Never,
})
const editor = Page.define({
  path: "/books",
  actions: { save },
  view: (page, ui) => ui.el("button", page.intent("save"), "Save"),
})
const app = App.define({ pages: [editor] })

it("serves documents and actions in spans a tracer sees", async () => {
  const spans: Array<{ readonly name: string; readonly attributes: ReadonlyMap<string, unknown> }> = []
  const recording = Tracer.make({
    span(options) {
      const span = Tracer.nativeTracer.span(options)
      spans.push({
        name: options.name,
        attributes: span.attributes,
      })
      return span
    },
  })
  const entry = createServerEntry(app, {
    actions: [ServerActions.bind(editor, "save", ({ input }) => Effect.succeed(input.title))],
    appLayer: Layer.succeed(Tracer.Tracer, recording),
  })
  const origin = "https://books.test"
  await entry.render(
    new Request(origin + "/books?secret=1"),
    "<html><body><main><!--router-view--></main><!--router-tail--></body></html>",
  )
  const document = spans.find((span) => span.name === "Adeptus.document")
  expect(document?.attributes.get("url.path")).toBe("/books")
  expect(document?.attributes.get("http.request.method")).toBe("GET")
  await entry.handleRequest(
    new Request(origin + "/books", {
      method: "POST",
      headers: { origin },
      body: new URLSearchParams({ intent: "save", title: "Comets" }),
    }),
  )
  expect(spans.map((span) => span.name)).toEqual(
    expect.arrayContaining(["Adeptus.action", "Adeptus.stage.validation", "Adeptus.stage.handler"]),
  )
  const served = spans.filter((span) => span.name === "Adeptus.document" || span.name === "Adeptus.action")
  expect(served.flatMap((span) => [...span.attributes.values()]).join(" ")).not.toContain("secret")
  await entry.dispose()
})
