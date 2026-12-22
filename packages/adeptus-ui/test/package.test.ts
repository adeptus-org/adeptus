import { readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Schema } from "effect"
import { build } from "vite-plus"
import { expect, it } from "vitest"

const Target = Schema.Struct({ types: Schema.String, import: Schema.String, default: Schema.String })
const Manifest = Schema.Struct({
  sideEffects: Schema.Array(Schema.String),
  exports: Schema.Record(Schema.String, Schema.Union([Schema.String, Target])),
})
const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
)

it("resolves every entry for import, require-style default and its manifest", () => {
  const components = readdirSync(new URL("../src/components", import.meta.url)).map(
    (file) => `./${file.replace(/\.ts$/, "")}`,
  )
  const subpaths = [".", "./primitive", "./lint", ...components]
  expect(Object.keys(manifest.exports)).toEqual(expect.arrayContaining([...subpaths, "./package.json", "./layer.css"]))
  for (const subpath of subpaths) {
    const target = manifest.exports[subpath]
    expect(target).toMatchObject({ import: expect.any(String) })
    if (typeof target === "object") expect(target.default).toBe(target.import)
  }
})

it("reads no server module of the framework, which a browser build refuses", async () => {
  const read: Array<string> = []
  await build({
    configFile: false,
    logLevel: "silent",
    plugins: [{ name: "read", transform: (_, id) => void read.push(id) }],
    build: { write: false, rollupOptions: { input: fileURLToPath(new URL("../src/index.ts", import.meta.url)) } },
  })
  const core = read.flatMap((id) => /\/(?:@adeptus\/core|packages\/adeptus)\/dist\/(.*)$/.exec(id)?.[1] ?? [])
  expect(core.length).toBeGreaterThan(0)
  expect(core.filter((path) => /^(?:server|node|worker|vite)(?:\.js|\/)/.test(path))).toEqual([])
}, 120_000)

it("keeps the stylesheet when a bundler drops unused modules", () => {
  expect(manifest.sideEffects).toContain("*.css")
})
