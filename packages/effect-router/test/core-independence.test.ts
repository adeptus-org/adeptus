// The core (`effect-router`, `/web`, `/server`, and every other entry) never imports
// the retaining cache (`effect-router/cache`): a router that keeps nothing ships none
// of it. Checked on the sources, with the toolchain's parser (oxc) reading each module: every
// import (static, side-effect, dynamic, a re-export, whatever its quotes) outside
// `src/cache` resolves outside it, by path or by the package's name.
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseSync } from "vite-plus"
import { expect, it } from "vitest"

const src = resolve(dirname(fileURLToPath(import.meta.url)), "../src")
const cache = join(src, "cache")

const filesIn = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts")).map((name) => join(dir, name))

/** Every module a source names, as the parser reads them. A dynamic import of an
 * expression names no module: only a string one is kept, its quotes taken off. */
const importsIn = (fileName: string, code: string): ReadonlyArray<string> => {
  const { module } = parseSync(fileName, code)
  return [
    ...module.staticImports.map(({ moduleRequest }) => moduleRequest.value),
    ...module.staticExports.flatMap(({ entries }) => entries.flatMap(({ moduleRequest }) => moduleRequest ? [moduleRequest.value] : [])),
    ...module.dynamicImports.map(({ moduleRequest }) => code.slice(moduleRequest.start, moduleRequest.end))
      .flatMap((text) => /^(["'`])([^"'`]*)\1$/.exec(text)?.slice(2, 3) ?? [text]),
  ]
}
const importsOf = (file: string) => importsIn(file, readFileSync(file, "utf8"))

/** Whether a module named from `file` is the retaining cache. */
const isCache = (file: string, specifier: string) =>
  specifier.startsWith(".")
    ? [resolve(dirname(file), specifier)].some((target) => target === cache || target.startsWith(cache + "/"))
    : specifier === "effect-router/cache" || specifier.startsWith("effect-router/cache/")

it("reads imports however they are written", () => {
  const sample = join(src, "sample.ts")
  const written = `import './cache/Memory'\nexport * from "./cache"\nconst lazy = () => import('effect-router/cache')\n`
  expect(importsIn(sample, written).map((specifier) => isCache(sample, specifier))).toEqual([true, true, true])
})

it("no module outside effect-router/cache imports it", () => {
  const offending = filesIn(src)
    .filter((file) => !file.startsWith(cache + "/"))
    .flatMap((file) => importsOf(file).filter((specifier) => isCache(file, specifier)).map((specifier) => `${relative(src, file)} -> ${specifier}`))
  expect(offending).toEqual([])
})
