import { Effect, Option } from "effect"
import { escapeAttribute, escapeText } from "@adeptus/core/renderer"
import { createServerEntry } from "@adeptus/core/server"
import { app } from "./app"
import { articles } from "./articles"
import { apiHref, apiIndex, articleHref, headFor } from "./paths"

export { articles }
export { markdown } from "./markdown"

// The generated reference is build output: a module list that does not decode is a
// broken build, and the build should stop.
const modules = Effect.runSync(Effect.orDie(apiIndex))

export const pagePaths = [
  "/",
  ...articles.map(({ slug }) => articleHref(slug)),
  ...(modules.length ? [apiHref(), ...modules.map(({ pkg, module }) => apiHref(pkg, module))] : []),
]

const entry = createServerEntry(app, {
  headers: () => ({ "cache-control": "public, max-age=0" }),
  status: ({ screen }) =>
    screen._tag === "Failed" && screen.error._tag === "LoadFailed" ? Option.some(404) : Option.none(),
})

export async function render(request: Request, template: string) {
  const head = await Effect.runPromise(headFor(new URL(request.url)))
  const shell = template
    .replace("<!--docs-title-->", () => escapeText(head.title))
    .replace("__DOCS_DESCRIPTION__", () => escapeAttribute(head.description))
  return entry.render(request, shell)
}
