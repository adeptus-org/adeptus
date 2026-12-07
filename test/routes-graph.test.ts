import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { expect, it } from "vitest"

/** Every module of the project a module imports, followed through: what a bundle
 * that starts from it brings along. */
function graph(entry: string): ReadonlySet<string> {
  const seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const source = readFileSync(file, "utf8")
    for (const [, specifier] of source.matchAll(/(?:import|export)[^"']*?from\s+["']([^"']+)["']/g)) {
      if (!specifier!.startsWith(".")) continue
      const base = resolve(dirname(file), specifier!)
      const candidates = [`${base}.ts`, `${base}/index.ts`, base]
      const found = candidates.find((candidate) => {
        try {
          return readFileSync(candidate) !== undefined
        } catch {
          return false
        }
      })
      if (found) visit(found)
    }
  }
  visit(resolve(entry))
  return seen
}

const relative = (file: string) => file.slice(resolve("src").length + 1)

/** The demo's routes, one module for each feature. */
const routeModules = ["activity", "catalog", "inbox", "projects"].map((feature) => `src/demo/app/${feature}/routes.ts`)

it("the demo's routes bring neither the web, nor a view, nor the fake API: a server, a link or a test can import them", () => {
  for (const entry of routeModules) {
    const modules = [...graph(entry)].map(relative)
    expect(modules.filter((file) =>
      file.startsWith("router/web/") || file.startsWith("demo/playground/") || file.endsWith(".view.ts")
    )).toEqual([])
  }
  expect([...graph("src/demo/app/projects/routes.ts")].map(relative)).toContain("demo/app/api.ts")
})

it("the demo's app brings its views: what the client and the server mount", () => {
  const modules = [...graph("src/demo/app/app.ts")].map(relative)
  expect(modules).toContain("demo/app/catalog/catalog.view.ts")
  expect(modules).toContain("router/web/index.ts")
  // A lazy view is imported when its route is drawn, not with the app.
  expect(modules).not.toContain("demo/app/projects/edit.view.ts")
})
