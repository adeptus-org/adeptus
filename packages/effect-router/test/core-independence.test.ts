// The core (`effect-router`, `/web`, `/server`, and every other entry) never imports
// the retaining cache (`effect-router/cache`): a router that keeps nothing ships none
// of it. Checked on the sources, with the toolchain's parser (oxc) reading each module: every
// import (static, side-effect, dynamic, a re-export, whatever its quotes) outside
// `src/cache` resolves outside it, by path or by the package's name.
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseSync, Visitor } from "vite-plus"
import { expect, it } from "vitest"

const src = resolve(dirname(fileURLToPath(import.meta.url)), "../src")
const cache = join(src, "cache")

const filesIn = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts")).map((name) => join(dir, name))

/** Every module a source names, as the parser reads them. A dynamic import of an
 * expression names no module: only a string one is kept, its quotes taken off. */
const importsIn = (fileName: string, code: string): ReadonlyArray<string> => {
  const imports: Array<string> = []
  new Visitor({
    ImportDeclaration: ({ source }) => { imports.push(source.value) },
    ExportAllDeclaration: ({ source }) => { imports.push(source.value) },
    ExportNamedDeclaration: ({ source }) => { if (source) imports.push(source.value) },
    TSImportType: ({ source }) => { imports.push(source.value) },
    TSExternalModuleReference: ({ expression }) => { imports.push(expression.value) },
    ImportExpression: ({ source }) => {
      if (source.type === "Literal" && typeof source.value === "string") imports.push(source.value)
      if (source.type === "TemplateLiteral" && source.expressions.length === 0) {
        const value = source.quasis[0]?.value.cooked
        if (value != null) imports.push(value)
      }
    },
  }).visit(parseSync(fileName, code).program)
  return imports
}
const importsOf = (file: string) => importsIn(file, readFileSync(file, "utf8"))

/** Whether a module named from `file` is the retaining cache. */
const isCache = (file: string, specifier: string) => {
  if (!specifier.startsWith(".")) return specifier === "effect-router/cache" || specifier.startsWith("effect-router/cache/")
  const target = resolve(dirname(file), specifier)
  return target === cache || target.startsWith(cache + "/")
}

it("reads imports however they are written", () => {
  const sample = join(src, "sample.ts")
  const written = `import './cache/Memory'\nexport * from "./cache"\nconst lazy = () => import('effect-router/cache')\ntype Adapter = import('effect-router/cache').Adapter\n`
  expect(importsIn(sample, written).map((specifier) => isCache(sample, specifier))).toEqual([true, true, true, true])
})

it("no module outside effect-router/cache imports it", () => {
  const offending = filesIn(src)
    .filter((file) => !file.startsWith(cache + "/"))
    .flatMap((file) => importsOf(file).filter((specifier) => isCache(file, specifier)).map((specifier) => `${relative(src, file)} -> ${specifier}`))
  expect(offending).toEqual([])
})
