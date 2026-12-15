import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { SourceMap } from "node:module"
import { dirname, relative, resolve } from "node:path"
import { brotliCompressSync, constants, gzipSync } from "node:zlib"
import { chromium } from "playwright"
import { build } from "vite"
import { effectSite, fixture } from "./servers.mjs"

const unmapped = "(unmapped)"
const sha256 = (data) => createHash("sha256").update(data).digest("hex")

function sourceName(source, mapDirectory) {
  if (!source) return unmapped
  const path = relative(process.cwd(), resolve(mapDirectory, source)).replaceAll("\\", "/")
  return path.replace(/^.*\/(?=(?:packages|examples|node_modules)\/)/, "")
}

function owner(source) {
  if (source === unmapped) return "unmapped"
  if (/\/rolldown-runtime-[^/]+\.js$/.test(source) || source.includes("vite/modulepreload")) return "bundler"
  if (source.startsWith("node_modules/effect/")) return "effect"
  if (/^(packages|node_modules)\/adeptus\//.test(source)) return "router"
  if (source.startsWith("examples/market/")) return "market"
  return "other"
}

function addBytes(totals, name, bytes) {
  totals.set(name, (totals.get(name) ?? 0) + bytes)
}

// vp pack marks the original TypeScript modules inside its published JS files.
function routerSections(content) {
  let current = "(package glue)"
  return (content ?? "").split("\n").map((line) => {
    const match = /^\/\/ (src\/[^ ]+\.ts)$/.exec(line)
    if (match) current = match[1]
    return current
  })
}

// Each mapped segment owns bytes up to the next column on the same line.
// Walk backwards to the segment start. Columns use UTF-16, sizes use UTF-8.
function attribute(chunk, totals, routerFiles, outDir) {
  const payload = JSON.parse(chunk.map.toString())
  const sourceMap = new SourceMap(payload)
  const mapDirectory = dirname(resolve(outDir, chunk.fileName))
  const sourceNames = new Map(),
    sections = new Map()
  for (const [index, source] of payload.sources.entries()) {
    const name = sourceName(source, mapDirectory)
    sourceNames.set(source, name)
    if (owner(name) === "router") sections.set(source, routerSections(payload.sourcesContent?.[index]))
  }
  const lines = chunk.code.split("\n")
  addBytes(totals, unmapped, lines.length - 1)
  for (const [lineNumber, line] of lines.entries()) {
    let end = line.length
    while (end > 0) {
      const entry = sourceMap.findEntry(lineNumber, end - 1)
      const mappedLine = entry.generatedLine === lineNumber
      const start = mappedLine ? entry.generatedColumn : 0
      const source = mappedLine ? entry.originalSource : undefined
      const bytes = Buffer.byteLength(line.slice(start, end))
      addBytes(totals, sourceNames.get(source) ?? unmapped, bytes)
      const labels = sections.get(source)
      if (labels) addBytes(routerFiles, labels[entry.originalLine] ?? "(package glue)", bytes)
      end = start
    }
  }
}

const provider = await fixture()
let site, browser
try {
  site = await effectSite(provider.origin)
  browser = await chromium.launch()
  const page = await browser.newPage()
  const responses = new Map()
  page.on("response", (response) => responses.set(response.url(), response))
  const route = "/public-demo/item/BTC-USD"
  const document = await page.goto(site.origin + route)
  assert.equal(document.status(), 200)
  await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
  await page.locator('[data-trade-id="97"]').waitFor()
  const scripts = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((r) => /javascript/i.test(r.contentType) || /\.[cm]?js$/.test(new URL(r.name).pathname))
      .map((r) => ({ url: r.name, decodedBytes: r.decodedBodySize, encodedBytes: r.encodedBodySize })),
  )
  assert.ok(scripts.length > 0)

  const outDir = resolve("examples/market/dist/client")
  const result = await build({
    root: resolve("examples/market"),
    logLevel: "warn",
    define: { "import.meta.env.VITE_MARKET_REST_ORIGIN": JSON.stringify(provider.origin) },
    build: { write: false, sourcemap: "hidden", outDir },
  })
  const chunks = new Map(result.output.filter((f) => f.type === "chunk").map((f) => ["/" + f.fileName, f]))
  const sources = new Map(),
    routerFiles = new Map(),
    assets = []
  for (const { url, decodedBytes, encodedBytes } of scripts) {
    const path = new URL(url).pathname
    const response = responses.get(url)
    const chunk = chunks.get(path)
    assert.ok(chunk?.map && response, "missing build or network response for " + path)
    const body = await response.body()
    assert.equal(body.length, decodedBytes)
    assert.equal(sha256(body), sha256(chunk.code), "source map describes different bytes from the network")
    attribute(chunk, sources, routerFiles, outDir)
    assets.push({
      path,
      sha256: sha256(body),
      decodedBytes,
      encodedBytes,
      contentEncoding: response.headers()["content-encoding"] ?? "identity",
      gzip6Bytes: gzipSync(body, { level: 6 }).length,
      brotli11Bytes: brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
    })
  }
  const byOwner = {}
  for (const [source, bytes] of sources) {
    const key = owner(source)
    byOwner[key] = (byOwner[key] ?? 0) + bytes
  }
  const decodedBytes = assets.reduce((total, asset) => total + asset.decodedBytes, 0)
  assert.equal(
    Object.values(byOwner).reduce((total, bytes) => total + bytes, 0),
    decodedBytes,
  )
  assert.equal(
    [...routerFiles.values()].reduce((total, bytes) => total + bytes, 0),
    byOwner.router ?? 0,
  )
  const sorted = (totals) => Object.fromEntries([...totals].sort((a, b) => b[1] - a[1]))
  console.log(
    JSON.stringify(
      {
        route,
        node: process.version,
        chromium: browser.version(),
        assets,
        decodedBytes,
        byOwner,
        sources: sorted(sources),
        routerFiles: sorted(routerFiles),
      },
      null,
      2,
    ),
  )
} finally {
  try {
    await browser?.close()
  } finally {
    try {
      await site?.close()
    } finally {
      await provider.close()
    }
  }
}
