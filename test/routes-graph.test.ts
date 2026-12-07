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

it("the demo's routes bring neither the web nor the fake API: a server can import them", () => {
  const modules = [...graph("src/demo/shared/routes/index.ts")].map((file) => file.slice(resolve("src").length + 1))
  expect(modules).toContain("demo/shared/services/project-api.ts")
  expect(modules.filter((file) =>
    file.startsWith("router/web/") || file.endsWith(".fake.ts") ||
    file.endsWith(".ui.ts")
  )).toEqual([])
})
