import { Effect, Option } from "effect"
import { createServerEntry } from "@adeptus/core/server"
import { app, services } from "./app"
import { articles } from "./articles"
import { apiHref, apiIndex, articleHref } from "./paths"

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

export const { render, dispose } = createServerEntry(app, {
  appLayer: services,
  headers: () => ({ "cache-control": "public, max-age=0" }),
  status: ({ screen }) =>
    screen._tag === "Failed" && screen.error._tag === "LoadFailed" ? Option.some(404) : Option.none(),
})
