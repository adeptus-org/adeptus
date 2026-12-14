import assert from "node:assert/strict"
import { access, readFile } from "node:fs/promises"
import { serve } from "@adeptus/core/node"
import * as playground from "../examples/playground/dist/server/entry.server.js"

for (const name of ["market", "orbit", "playground", "supply", "weather"]) {
  const root = new URL("../examples/" + name + "/", import.meta.url)
  const pkg = JSON.parse(await readFile(new URL("package.json", root), "utf8"))
  assert.doesNotMatch(pkg.scripts.build, /--ssr\b/, name + " should build both environments together")
  await access(new URL("dist/client/index.html", root))
  await access(new URL("dist/server/entry.server.js", root))
}

const server = await serve(playground, {
  clientDir: new URL("../examples/playground/dist/client/", import.meta.url),
  port: 0,
})
try {
  const origin = "http://127.0.0.1:" + server.port
  const page = await fetch(origin + "/")
  assert.equal(page.status, 200)
  assert.match(await page.text(), /<h1[^>]*>Projects<\/h1>/)
  const stats = await fetch(origin + "/api/stats")
  assert.equal(stats.status, 200)
  assert.deepEqual(await stats.json(), { full: 0, notModified: 0 })
  console.log("Verified client and server outputs, Playground SSR and local API")
} finally {
  await server.close()
}
