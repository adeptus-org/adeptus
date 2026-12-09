// The router's engine is made of pieces that are services: each reads what it needs
// from its requirements and is built by its layer. Only the composition roots build
// them (`Router.make`, and `Navigations` for its own capabilities): any other module
// names a piece by its tag, never by how it is made, so a piece can be taken out,
// added or replaced (a test provides another) without touching the ones that use it.
// And none of them is the package's: no entry point exports an engine service.
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseSync, Visitor } from "vite-plus"
import { Context } from "effect"
import { expect, it } from "vitest"
import { ScreenState } from "../src/core/router/screen/Screens"

const src = resolve(dirname(fileURLToPath(import.meta.url)), "../src")
const engine = join(src, "core/router")
/** The only modules that build engine pieces. */
const roots = new Set([join(engine, "Router.ts"), join(engine, "navigation/Navigations.ts")])
/** What builds a piece: never imported by value outside the roots. */
const builders = new Set(["make", "layer", "firstLayer", "guarding"])

const filesIn = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts")).map((name) => join(dir, name))

/** The modules of the engine that are pieces: those that declare a service. */
const pieces = new Set(filesIn(engine).filter((file) => /extends Context\.Service</.test(readFileSync(file, "utf8"))))

interface Imported {
  readonly from: string
  /** The names imported by value; "*" for a namespace imported by value. */
  readonly values: ReadonlyArray<string>
}

const importsOf = (file: string): ReadonlyArray<Imported> => {
  const found: Array<Imported> = []
  new Visitor({
    ImportDeclaration: (node) => {
      const values = node.importKind === "type" ? [] : node.specifiers.flatMap((specifier) => {
        if (specifier.type === "ImportNamespaceSpecifier") return ["*"]
        if (specifier.type === "ImportDefaultSpecifier") return ["default"]
        if (specifier.importKind === "type") return []
        return [specifier.imported.type === "Identifier" ? specifier.imported.name : String(specifier.imported.value)]
      })
      found.push({ from: node.source.value, values })
    },
  }).visit(parseSync(file, readFileSync(file, "utf8")).program)
  return found
}

const target = (file: string, specifier: string) => {
  const path = resolve(dirname(file), specifier)
  return path.endsWith(".ts") ? path : `${path}.ts`
}

it("knows the engine's pieces", () => {
  expect(pieces.size).toBeGreaterThan(25)
  expect(pieces.has(join(engine, "resources/Resources.ts"))).toBe(true)
  expect(pieces.has(join(engine, "navigation/Commits.ts"))).toBe(true)
  // What the export check looks for: a tag, by its key.
  expect(Context.isKey(ScreenState) && ScreenState.key).toBe("effect-router/router/ScreenState")
})

it("builds every piece of the engine only in its composition roots", () => {
  const breaches = filesIn(src).filter((file) => !roots.has(file)).flatMap((file) =>
    importsOf(file)
      .filter(({ from }) => from.startsWith("."))
      .filter(({ from }) => pieces.has(target(file, from)))
      .flatMap(({ from, values }) =>
        values.filter((name) => name === "*" || builders.has(name)).map((name) => `${relative(src, file)} → ${name} of ${from}`)
      )
  )
  expect(breaches).toEqual([])
})

it("exports no engine service from any entry point of the package", async () => {
  const entries = ["index.ts", "web/index.ts", "web/advanced.ts", "server/index.ts", "navigation/public.ts", "advanced.ts", "cache/index.ts", "renderer/index.ts"]
  const exported = await Promise.all(entries.map(async (entry) => Object.values(await import(join(src, entry)) as Record<string, unknown>)))
  // One level into namespaces (`export * as X`) too.
  const values = exported.flat().flatMap((value) =>
    typeof value === "object" && value !== null ? [value, ...Object.values(value)] : [value]
  )
  const engineKeys = values.flatMap((value) =>
    Context.isKey(value) && value.key.startsWith("effect-router/router/") ? [value.key] : []
  )
  expect(engineKeys).toEqual([])
})

it("names every engine service once, under the engine's own prefix", async () => {
  const modules = await Promise.all([...pieces].map(async (file) => Object.values(await import(file) as Record<string, unknown>)))
  const keys = modules.flat().flatMap((value) => Context.isKey(value) ? [value.key] : [])
  expect(keys.length).toBeGreaterThanOrEqual(pieces.size)
  expect(keys.filter((key) => !key.startsWith("effect-router/router/"))).toEqual([])
  expect(new Set(keys).size).toBe(keys.length)
})
