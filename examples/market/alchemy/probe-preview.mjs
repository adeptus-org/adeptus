import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { compatibilityDate } from "./config.ts"

const preview = new Miniflare(
  convertV4MiniflareOptions({
    name: "market-preview",
    compatibilityDate,
    modules: true,
    scriptPath: "dist/ssr/index.js",
    assets: {
      directory: "dist/client",
      binding: "ASSETS",
      run_worker_first: true,
      routerConfig: { has_user_worker: true },
      assetConfig: { html_handling: "none", not_found_handling: "none" },
    },
    d1Databases: ["DB"],
  }),
)
try {
  const database = await preview.getD1Database("DB")
  await database.exec(await readFile("migrations/0001_catalog.sql", "utf8"))
  const revision = await database.prepare("SELECT revision FROM catalog_revision").first("revision")
  const url = new URL("/public-demo/", await preview.ready)
  const response = await fetch(url)
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.match(html, /data-testid="catalog"/)
  assert.ok(html.includes("D1 · " + revision))
  assert.doesNotMatch(html, /__ROUTER_NONCE__/)
  const endpoint = await fetch(new URL("_data/list?args=%7B%7D", url))
  assert.equal(endpoint.status, 200)
  assert.ok((await endpoint.text()).includes(revision))
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)]
  assert.equal(assets.length, 2)
  for (const [, asset] of assets) {
    const result = await fetch(new URL(asset, url))
    assert.equal(result.status, 200)
    assert.doesNotMatch(result.headers.get("content-type"), /text\/html/)
    await result.arrayBuffer()
  }
  console.log("Built SSR + D1 + endpoint + JS + CSS passed in workerd")
} finally {
  await preview.dispose()
}
