// Install both archives outside the workspace. Use each project's own Vite.
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { chromium } from "playwright"
import { packRelease, releaseArchives } from "./pack-release.mjs"

const sandbox = await mkdtemp(join(tmpdir(), "adeptus-starters-"))
const browser = await chromium.launch()
const install = ["install", "--prefer-offline", "--no-fund", "--no-audit"]
const npm = (cwd, ...args) => execFileSync("npm", args, { cwd, stdio: "inherit" })
const text = file => readFile(file, "utf8")
const deep = "/trails/Calima"

async function exercise(project, template, mode) {
  const { createServer, preview } = await import(pathToFileURL(join(project, "node_modules/vite-plus/dist/index.js")))
  const listen = { host: "127.0.0.1", port: 0 }
  const config = { root: project, logLevel: "error", server: listen, preview: listen }
  const server = mode === "dev" ? await (await createServer(config)).listen() : await preview(config)
  const site = template === "static"
  const page = await browser.newPage({ javaScriptEnabled: !site })
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text())
  })
  try {
    const origin = new URL(server.resolvedUrls.local[0]).origin
    const doc = await page.goto(origin + deep)
    assert.equal(doc.status(), 200)
    if (template !== "spa") {
      const html = await doc.text()
      assert.match(html, /<h1>Notes for Calima<\/h1>/)
      assert.match(html, /<title>Notes for Calima<\/title>/)
      if (site && mode === "preview") assert.doesNotMatch(html, /<script\b|router-state/)
      if (!site && mode === "preview") {
        const csp = doc.headers()["content-security-policy"]
        const nonce = /'nonce-([^']+)'/.exec(csp)?.[1]
        assert.ok(nonce && html.includes('nonce="' + nonce + '"'))
        const head = await page.request.head(origin + deep)
        assert.equal(head.status(), 200)
        assert.notEqual(head.headers()["content-security-policy"], csp)
      }
      const missing = await page.request.get(origin + "/unknown", { headers: { accept: "text/html" } })
      assert.equal(missing.status(), 404)
    }
    if (!site) {
      await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
      await page.evaluate(() => { window.currentDocument = document })
    }
    await page.getByRole("link", { name: "All trails" }).click()
    await page.getByRole("link", { name: "Dapa" }).click()
    await page.getByRole("heading", { name: "Notes for Dapa" }).waitFor()
    assert.equal(await page.title(), "Notes for Dapa")
    if (!site) assert.ok(await page.evaluate(() => window.currentDocument === document))
    if (template === "app" && mode === "dev") {
      const file = join(project, "src/app.ts")
      const source = await text(file)
      await writeFile(file, source.replace("Notes for ", "Walk to "))
      await page.getByRole("heading", { name: "Walk to Dapa" }).waitFor()
      await writeFile(file, source)
    }
    assert.deepEqual(errors, [])
    console.log("Passed", template, mode)
  } finally {
    await page.close()
    await server.close()
  }
}

function rejectBuild(project, expected) {
  const result = spawnSync("npm", ["run", "build"], { cwd: project, encoding: "utf8" })
  assert.notEqual(result.status, 0)
  assert.match(result.stdout + result.stderr, expected)
}

async function verifyStatic(project) {
  for (const path of ["", "trails/Calima", "trails/Dapa", "trails/Pance", "trails/Farallones"]) {
    const html = await text(join(project, "dist", path, "index.html"))
    assert.match(html, /<title>[^<]+<\/title>/)
    assert.match(html, /href="\/assets\/[^"]+\.css"/)
    assert.doesNotMatch(html, /<script\b|router-state/)
  }
  assert.doesNotMatch(await text(join(project, "dist/404.html")), /<script\b|router-state/)
  const file = join(project, "src/app.ts")
  const source = await text(file)
  await writeFile(file, source.replace("ssr: true,", "").replace("dataSchema: Schema.String,", ""))
  rejectBuild(project, /Cannot prerender \/trails\/Calima/)
  await writeFile(file, source)
  const config = join(project, "vite.config.ts")
  await writeFile(config, (await text(config)).replace("prerender:", "hydrate: true, prerender:"))
  npm(project, "run", "build")
  const { preview } = await import(pathToFileURL(join(project, "node_modules/vite-plus/dist/index.js")))
  const server = await preview({ root: project, logLevel: "error", preview: { host: "127.0.0.1", port: 0 } })
  const page = await browser.newPage()
  try {
    const origin = new URL(server.resolvedUrls.local[0]).origin
    for (const suffix of ["/", "/index.html"]) {
      await page.goto(origin + deep + suffix + "?a=1#trail")
      await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
      assert.equal(page.url(), origin + deep + "?a=1#trail")
      assert.equal(await page.locator("h1").textContent(), "Notes for Calima")
    }
  } finally {
    await page.close()
    await server.close()
  }
  await writeFile(join(project, "src/entry.server.ts"), `
    import { createServerEntry } from "@adeptus/core/server"
    import { app } from "./app"
    export const { render } = createServerEntry(app, {
      headers: () => ({ "cache-control": "private, no-store" }),
    })
  `)
  rejectBuild(project, /Cannot publish a private response/)
}

async function verifyClientBoundary(project) {
  assert.doesNotMatch(await text(join(project, "dist/index.html")), /<script\b[^>]*\basync\b/)
  const file = join(project, "src/app.ts")
  const source = await text(file)
  await writeFile(join(project, "src/secret.server.ts"), "export const secret = 3")
  await writeFile(file, 'import { secret } from "./secret.server"\nconsole.log(secret)\n' + source)
  rejectBuild(project, /Adeptus cannot import a server module/)
}

async function verifyFetch(project) {
  const config = join(project, "vite.config.ts")
  await writeFile(config, (await text(config)).replace("adeptus()", 'adeptus({ adapter: "fetch" })'))
  npm(project, "run", "build")
  const host = await import(pathToFileURL(join(project, "dist/server/fetch.mjs")))
  const response = await host.fetch(new Request("https://example.org" + deep))
  assert.equal(response.status, 200)
  assert.match(await response.text(), /<h1>Notes for Calima<\/h1>/)
  assert.equal((await host.fetch(new Request("https://example.org/", { method: "HEAD" }))).body, null)
}

try {
  const packages = process.env.ADEPTUS_RELEASE_DIR ? releaseArchives(process.env.ADEPTUS_RELEASE_DIR) : packRelease(sandbox)
  await writeFile(join(sandbox, "package.json"), JSON.stringify({ private: true }))
  npm(sandbox, ...install, packages["create-adeptus"])
  const create = join(sandbox, "node_modules/.bin/create-adeptus")
  for (const template of ["app", "static", "spa", "cloudflare"]) {
    const project = join(sandbox, template)
    execFileSync(create, [project, "--template", template, "--core", packages["@adeptus/core"]])
    npm(project, ...install)
    npm(project, "run", "typecheck")
    if (template !== "cloudflare") await exercise(project, template, "dev")
    npm(project, "run", "build")
    if (template !== "cloudflare") await exercise(project, template, "preview")
    if (template === "static") await verifyStatic(project)
    if (template === "spa") await verifyClientBoundary(project)
    if (template === "app") await verifyFetch(project)
    if (template === "cloudflare") {
      const worker = join(project, ".cloudflare/output/v1/workers/default")
      assert.match(await text(join(worker, "assets/index.html")), /src="\/assets\/[^"]+\.js"/)
      assert.equal(JSON.parse(await text(join(worker, "worker.config.json"))).env.ASSETS.type, "assets")
    }
  }
} finally {
  await browser.close()
  await rm(sandbox, { recursive: true, force: true })
}
