import { Effect, Option } from "effect"
import { escapeAttribute, escapeText } from "@adeptus/core/renderer"
import { createServerEntry } from "@adeptus/core/server"
import { app } from "./app"
import { articles } from "./articles"
import { articleHref, headFor } from "./paths"

export { articles }
export { markdown } from "./markdown"

export const pagePaths = ["/", ...articles.map(({ slug }) => articleHref(slug))]

const entry = createServerEntry(app, {
  headers: () => ({ "cache-control": "public, max-age=0" }),
  status: ({ screen }) =>
    screen._tag === "Failed" && screen.error._tag === "LoadFailed" && screen.error.error._tag === "ArticleMissing"
      ? Option.some(404)
      : Option.none(),
})

export async function render(request: Request, template: string) {
  const head = await Effect.runPromise(headFor(new URL(request.url)))
  const shell = template
    .replace("<!--docs-title-->", () => escapeText(head.title))
    .replace("__DOCS_DESCRIPTION__", () => escapeAttribute(head.description))
  return entry.render(request, shell)
}
