import { existsSync, readFileSync } from "node:fs"
import { dirname, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it } from "vite-plus/test"

const src = fileURLToPath(new URL("../src/", import.meta.url))

/** Every module of the project a module imports, followed through: what a bundle
 * that starts from it brings along. */
function graph(entry: string): ReadonlySet<string> {
  const seen = new Set<string>()
  const visit = (file: string) => {
    const name = relative(src, file)
    if (seen.has(name)) return
    seen.add(name)
    const source = readFileSync(file, "utf8")
    for (const [, specifier] of source.matchAll(/(?:import|export)[^"']*?from\s+["']([^"']+)["']/g)) {
      if (!specifier!.startsWith(".")) {
        seen.add(specifier!)
        continue
      }
      const base = resolve(dirname(file), specifier!)
      const candidates = [`${base}.ts`, `${base}/index.ts`, base]
      const found = candidates.find(existsSync)
      if (found) visit(found)
    }
  }
  visit(resolve(src, entry))
  return seen
}

/** The demo's routes, one module for each feature. */
const routeModules = ["activity", "catalog", "inbox", "projects"].map((feature) => `app/${feature}/routes.ts`)

it("the demo's routes bring neither the web, nor a view, nor the fake API: a server, a link or a test can import them", () => {
  for (const entry of routeModules) {
    const modules = [...graph(entry)]
    expect(
      modules.filter(
        (file) => file.startsWith("@adeptus/core/web") || file.startsWith("playground/") || file.endsWith(".view.ts"),
      ),
    ).toEqual([])
  }
  expect([...graph("app/projects/routes.ts")]).toContain("app/api.ts")
})

it("the demo's app brings its views: what the client and the server mount", () => {
  const modules = [...graph("app/app.ts")]
  expect(modules).toContain("app/catalog/catalog.view.ts")
  expect(modules).toContain("@adeptus/core/web")
  // A lazy view is imported when its route is drawn, not with the app.
  expect(modules).not.toContain("app/projects/edit.view.ts")
})
