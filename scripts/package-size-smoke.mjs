import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { build } from "vite"

// Copied into the tarball consumer so both Vite and the inputs resolve its installed packages.
async function clientBytes(name, source, excluded) {
  const input = resolve(name + ".mjs")
  await writeFile(input, source)
  const { output } = await build({
    configFile: false,
    logLevel: "warn",
    build: { minify: true, write: false, rolldownOptions: { input } },
  })
  const chunks = output.filter((item) => item.type === "chunk")
  assert.ok(
    chunks.some((chunk) => chunk.isEntry),
    `${name} must produce a browser entry`,
  )
  const files = new Set(chunks.map((chunk) => chunk.fileName))
  for (const chunk of chunks) {
    if (excluded) assert.ok(!chunk.code.includes(excluded), `${name} retained ${excluded}`)
    for (const dependency of [...chunk.imports, ...chunk.dynamicImports]) {
      assert.ok(files.has(dependency), `${name} externalized ${dependency}`)
    }
  }
  return chunks.reduce((bytes, chunk) => bytes + Buffer.byteLength(chunk.code), 0)
}

// Separate builds keep shared dependencies in the cost of *each* standalone consumer.
const schema = await clientBytes("schema-string", 'import { Schema } from "effect"; globalThis.result = Schema.String')
const routeId = await clientBytes("route-id", 'import { RouteId } from "@adeptus/core"; globalThis.result = RouteId')
const dom = await clientBytes(
  "dom-view",
  'import { dom } from "@adeptus/core/web"; globalThis.result = dom(globalThis.draw)',
)
console.log(`Minified client bytes: Schema.String ${schema}, RouteId ${routeId}, dom ${dom}`)
// Leave room for bundler scaffolding while catching unrelated schema or router initialization.
assert.ok(dom <= 1024, `dom shipped ${dom} bytes (budget 1024)`)
assert.ok(routeId <= schema + 1024, `RouteId shipped ${routeId} bytes (Schema.String ${schema} + 1024)`)

// Referencing a single member must leave unrelated tagged errors out of the client.
await clientBytes(
  "page-define",
  'import { Page } from "@adeptus/core/web"; globalThis.result = Page.define',
  "ElementResourceInUse",
)
await clientBytes(
  "query-client",
  'import { Query } from "@adeptus/core"; globalThis.result = Query.client',
  "QueryTransportError",
)

// Private memory has no remote winner or disk restoration path.
await clientBytes(
  "memory-cache",
  'import * as Cache from "@adeptus/core/cache"; globalThis.result = Cache.memory',
  '"stored"',
)
