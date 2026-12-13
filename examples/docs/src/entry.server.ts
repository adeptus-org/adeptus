import { Effect, Layer, Option } from "effect"
import { Session } from "@adeptus/core"
import { escapeAttribute, escapeText } from "@adeptus/core/renderer"
import { DocumentShell, ServerRouter } from "@adeptus/core/server"
import { app } from "./app"
import { articles } from "./articles"
import { articleHref, headFor } from "./paths"
import * as Templates from "@adeptus/core/renderer/template"

export const pagePaths = ["/", ...articles.map(({ slug }) => articleHref(slug))]

const handle = ServerRouter.handler(app, {
  status: ({ screen }) =>
    screen._tag === "Failed" && screen.error._tag === "LoadFailed" && screen.error.error._tag === "ArticleMissing"
      ? Option.some(404)
      : Option.none(),
})

export function render(request: Request, template: string) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const head = yield* headFor(new URL(request.url))
      const shell = template
        .replace("<!--docs-title-->", () => escapeText(head.title))
        .replace("__DOCS_DESCRIPTION__", () => escapeAttribute(head.description))
      return yield* handle(request).pipe(
        Effect.provide(Layer.mergeAll(Session.anonymous, DocumentShell.layer(shell), Templates.layer)),
      )
    }),
  )
}
