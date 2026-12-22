// The package as a bundler, a runtime and npm read its manifest: every entry resolves
// under `import` and `default`, the manifest itself is an entry, nothing is kept for
// its side effects, and it asks for the Node.js versions the starters ask for.
import { readFileSync } from "node:fs"
import { Schema } from "effect"
import { expect, it } from "vitest"
import config from "../../vite.config"

const Target = Schema.Struct({ types: Schema.String, import: Schema.String, default: Schema.String })
const Manifest = Schema.Struct({
  sideEffects: Schema.Literal(false),
  files: Schema.Array(Schema.String),
  engines: Schema.Struct({ node: Schema.String }),
  exports: Schema.Record(Schema.String, Schema.Union([Schema.String, Target])),
})
const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
)
/** The entries `vp pack` builds, by the name of the file it writes. */
const Pack = Schema.decodeUnknownSync(Schema.Struct({ entry: Schema.Record(Schema.String, Schema.String) }))(
  config.pack,
)
const starter = readFileSync(new URL("../../../create-adeptus/index.mjs", import.meta.url), "utf8")

it("resolves every entry for import, require-style default and its manifest", () => {
  expect(Object.keys(manifest.exports)).toEqual([
    ".",
    "./web",
    "./web/advanced",
    "./server",
    "./server/http",
    "./navigation",
    "./advanced",
    "./cache",
    "./renderer",
    "./renderer/template",
    "./node",
    "./worker",
    "./vite",
    "./testing",
    "./lint",
    "./internal",
    "./package.json",
  ])
  expect(manifest.exports["./package.json"]).toBe("./package.json")
  const built = Object.keys(Pack.entry).map((name) => `./dist/${name}.js`)
  for (const [subpath, target] of Object.entries(manifest.exports)) {
    if (typeof target === "string") continue
    expect(target.default, subpath).toBe(target.import)
    expect(built, subpath).toContain(target.import)
    expect(target.types, subpath).toBe(target.import.replace(/\.js$/, ".d.ts"))
  }
})

it("ships no stylesheet or module a bundler must keep for its side effects", () => {
  expect(manifest.sideEffects).toBe(false)
  expect(manifest.files.filter((file) => file.endsWith(".css"))).toEqual([])
})

it("asks for the Node.js versions the starters ask for", () => {
  expect(starter).toContain(`node: "${manifest.engines.node}"`)
})
