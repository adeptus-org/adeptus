// Install both archives outside the workspace. Use each project's own Vite.
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { pathToFileURL } from "node:url"
import { chromium } from "playwright"
import { packRelease, releaseArchives } from "./pack-release.mjs"

const sandbox = await mkdtemp(join(tmpdir(), "adeptus-starters-"))
const browser = await chromium.launch()
const install = ["install", "--prefer-offline", "--no-fund", "--no-audit"]
// A dev server started in this process sets NODE_ENV=development. Run each npm
// script with the environment a user's shell would give it.
const shell = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_ENV"))
const npm = (cwd, ...args) => execFileSync("npm", args, { cwd, stdio: "inherit", env: shell() })
const text = file => readFile(file, "utf8")
const deep = "/trails/Calima"
// Gzipped JavaScript of the app template's client build. Raise it deliberately.
const clientBudget = 149_600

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
      assert.match(html, /<h1[^>]*>Notes for Calima<\/h1>/)
      assert.match(html, /<title>Notes for Calima<\/title>/)
      if (site && mode === "preview") assert.doesNotMatch(html, /<script\b|router-state/)
      if (!site && mode === "preview") {
        const csp = doc.headers()["content-security-policy"]
        const nonce = /'nonce-([^']+)'/.exec(csp)?.[1]
        assert.ok(nonce && html.includes('nonce="' + nonce + '"'), "Expected the nonce of " + csp + " in the document")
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
    if (!site) await page.waitForFunction(() => document.activeElement?.textContent === "Notes for Dapa")
    assert.equal(await page.title(), "Notes for Dapa")
    if (!site) {
      assert.ok(await page.evaluate(() => window.currentDocument === document))
      assert.ok(await page.evaluate(() => document.activeElement?.hasAttribute("data-router-focus")))
    }
    if (!site && mode === "dev") await checkMcp(page, origin)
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

// The starter registers this endpoint in .mcp.json. The open tab must answer through it.
async function checkMcp(page, origin) {
  const call = async (name, args = {}) => {
    const response = await page.request.post(origin + "/__adeptus/mcp", {
      data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    })
    assert.equal(response.status(), 200)
    const { result } = await response.json()
    return JSON.parse(result.content[0].text)
  }
  for (let attempt = 0; (await call("list_tabs")).tabs.length === 0; attempt++) {
    assert.ok(attempt < 50, "No tab connected to the DevTools MCP")
    await page.waitForTimeout(100)
  }
  const { snapshot } = await call("get_snapshot")
  assert.deepEqual([snapshot.href, snapshot.screen], ["/trails/Dapa", "Ready"])
}

function checkClientBudget(project) {
  const assets = join(project, "dist/client/assets")
  const files = readdirSync(assets).filter(file => file.endsWith(".js"))
  const size = files.reduce((total, file) => total + gzipSync(readFileSync(join(assets, file))).length, 0)
  console.log("Client JavaScript", size, "bytes gzipped")
  assert.ok(size <= clientBudget, "The app client grew to " + size + " gzipped bytes")
  for (const file of files) assert.doesNotMatch(readFileSync(join(assets, file), "utf8"), /__adeptus\/mcp|adeptus-devtools/)
}

function rejectBuild(project, expected) {
  const result = spawnSync("npm", ["run", "build"], { cwd: project, encoding: "utf8", env: shell() })
  assert.notEqual(result.status, 0)
  assert.match(result.stdout + result.stderr, expected)
}

async function addTrail(project) {
  const file = join(project, "src/app.ts")
  const source = await text(file)
  assert.match(source, /export const pagePaths\b/)
  assert.doesNotMatch(await text(join(project, "vite.config.ts")), /prerender|\/trails\//)
  const updated = source.replace('"Farallones"', '"Farallones", "La Cumbre"')
  assert.notEqual(updated, source)
  await writeFile(file, updated)
}

async function checkStaticPages(project, hydrate) {
  const home = await text(join(project, "dist/index.html"))
  assert.match(home, /href="\/trails\/La%20Cumbre"[^>]*>La Cumbre<\/a>/)
  for (const path of ["", "trails/Calima", "trails/Dapa", "trails/Pance", "trails/Farallones", "trails/La Cumbre"]) {
    const html = await text(join(project, "dist", path, "index.html"))
    assert.match(html, /<title>[^<]+<\/title>/)
    assert.match(html, /href="\/assets\/[^"]+\.css"/)
    if (path === "trails/La Cumbre") assert.match(html, /<h1 [^>]*data-router-focus[^>]*>Notes for La Cumbre<\/h1>/)
    if (hydrate) assert.match(html, /id="router-state"/)
    else assert.doesNotMatch(html, /<script\b|router-state/)
  }
  const missing = await text(join(project, "dist/404.html"))
  assert.match(missing, /Page not found/)
  if (!hydrate) assert.doesNotMatch(missing, /<script\b|router-state/)
}

async function verifyStatic(project) {
  await checkStaticPages(project, false)
  const file = join(project, "src/app.ts")
  const source = await text(file)
  await writeFile(file, source.replace("ssr: true,", "").replace("dataSchema: Schema.String,", ""))
  rejectBuild(project, /Cannot prerender \/trails\/Calima/)
  await writeFile(file, source)
  const config = join(project, "vite.config.ts")
  await writeFile(config, (await text(config)).replace('output: "static"', 'output: "static", hydrate: true'))
  npm(project, "run", "build")
  await checkStaticPages(project, true)
  const { preview } = await import(pathToFileURL(join(project, "node_modules/vite-plus/dist/index.js")))
  const server = await preview({ root: project, logLevel: "error", preview: { host: "127.0.0.1", port: 0 } })
  const page = await browser.newPage()
  try {
    const origin = new URL(server.resolvedUrls.local[0]).origin
    await page.goto(origin + "/")
    await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
    await page.getByRole("link", { name: "La Cumbre" }).click()
    await page.getByRole("heading", { name: "Notes for La Cumbre" }).waitFor()
    assert.equal(page.url(), origin + "/trails/La%20Cumbre")
    const missing = await page.request.get(origin + "/unknown", { headers: { accept: "text/html" } })
    assert.equal(missing.status(), 404)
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
    export { pagePaths } from "./app"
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
  const source = await text(config)
  const fetchConfig = source.replace("adeptus({ devtools: true })", 'adeptus({ devtools: true, adapter: "fetch" })')
  assert.notEqual(fetchConfig, source)
  await writeFile(config, fetchConfig)
  npm(project, "run", "build")
  const host = await import(pathToFileURL(join(project, "dist/server/fetch.mjs")))
  const response = await host.fetch(new Request("https://example.org" + deep))
  assert.equal(response.status, 200)
  assert.match(await response.text(), /<h1[^>]*>Notes for Calima<\/h1>/)
  assert.equal((await host.fetch(new Request("https://example.org/", { method: "HEAD" }))).body, null)
}

async function verifyWorkerActions(project) {
  const worker = join(project, ".cloudflare/output/v1/workers/default")
  const file = join(project, "src/app.ts")
  const source = await text(file)
  await writeFile(file, 'import { FormAction } from "@adeptus/core"\n' + source.replace("const home = Page.define({", `export const home = Page.define({
    actions: { save: FormAction.define({
      input: Schema.Struct({ title: Schema.String }), success: Schema.String, error: Schema.Never,
    }) },`))
  await writeFile(join(project, "src/app.server.ts"), `
    import { Context, Layer } from "effect"
    export class Prefix extends Context.Service<Prefix, string>()("worker/Prefix") {}
    export const services = Layer.succeed(Prefix, "worker-")
  `)
  await writeFile(join(project, "src/save.actions.server.ts"), `
    import { Effect } from "effect"
    import { ServerActions } from "@adeptus/core/server"
    import { home } from "./app"
    import { Prefix } from "./app.server"

    export default ServerActions.forPage(home, {
      save: ({ input }) => Effect.map(Prefix, value => value + input.title),
    })
  `)
  npm(project, "run", "typecheck")
  npm(project, "run", "build")
  const bundle = pathToFileURL(join(worker, "bundle/index.js"))
  const { default: generated } = await import(bundle)
  const post = () => new Request("https://example.org/", {
    method: "POST",
    headers: { origin: "https://example.org", accept: "application/vnd.adeptus.action+json" },
    body: new URLSearchParams({ intent: "save", title: "saved" }),
  })
  const response = await generated.fetch(post(), {}, {})
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { _tag: "Success", value: "worker-saved" })

  await writeFile(join(project, "src/entry.server.ts"), `
    export const render = async () => new Response("manual")
    export const handleRequest = async () => new Response("manual")
  `)
  npm(project, "run", "typecheck")
  npm(project, "run", "build")
  bundle.search = "manual"
  const { default: manual } = await import(bundle)
  assert.equal(await (await manual.fetch(post(), {}, {})).text(), "manual")
}

try {
  const packages = process.env.ADEPTUS_RELEASE_DIR ? releaseArchives(process.env.ADEPTUS_RELEASE_DIR) : packRelease(sandbox)
  await writeFile(join(sandbox, "package.json"), JSON.stringify({ private: true }))
  npm(sandbox, ...install, packages["create-adeptus"])
  const create = join(sandbox, "node_modules/.bin/create-adeptus")
  const help = execFileSync(create, ["--help"], { encoding: "utf8" })
  assert.doesNotMatch(help, /--core/)
  assert.match(help, /Node\.js/)
  for (const template of ["app", "static", "spa", "cloudflare"]) {
    const project = join(sandbox, template)
    execFileSync(create, [project, "--template", template, "--core", packages["@adeptus/core"]])
    assert.match(help, new RegExp("^  " + template + " +[A-Z]", "m"))
    const guide = await text(join(project, "README.md"))
    assert.ok(guide.includes("Adeptus `" + template + "` template"))
    assert.match(guide, /npm run typecheck/)
    assert.equal(guide.includes("npm run deploy"), template === "cloudflare")
    assert.equal(guide.includes("npm start"), template === "app")
    const agents = await text(join(project, "AGENTS.md"))
    assert.match(agents, /node_modules\/@adeptus\/core\/AGENTS\.md/)
    assert.match(agents, /skills\/adeptus-core\/SKILL\.md/)
    for (const command of ["npm run dev", "npm run typecheck", "npm test", "npm run build"]) assert.ok(agents.includes(command))
    assert.equal(await text(join(project, "CLAUDE.md")), "@AGENTS.md\n")
    const manifest = JSON.parse(await text(join(project, "package.json")))
    assert.match(manifest.engines.node, /^\^22\./)
    const inspected = template === "app" || template === "spa" || template === "cloudflare"
    assert.equal(!!manifest.devDependencies["@adeptus/devtools"], inspected)
    assert.equal(readdirSync(project).includes(".mcp.json"), inspected)
    if (inspected) {
      const mcp = JSON.parse(await text(join(project, ".mcp.json")))
      assert.equal(mcp.mcpServers.adeptus.url, "http://localhost:5173/__adeptus/mcp")
    }
    assert.equal(readdirSync(join(project, "src")).includes("app.server.ts"), template === "app" || template === "cloudflare")
    if (template === "static") await addTrail(project)
    else assert.doesNotMatch(await text(join(project, "src/app.ts")), /pagePaths/)
    npm(project, ...install)
    npm(project, "run", "typecheck")
    npm(project, "test")
    if (template !== "cloudflare") await exercise(project, template, "dev")
    npm(project, "run", "build")
    if (template !== "cloudflare") await exercise(project, template, "preview")
    if (template === "static") await verifyStatic(project)
    if (template === "spa") await verifyClientBoundary(project)
    if (template === "app") checkClientBudget(project)
    if (template === "app") await verifyFetch(project)
    if (template === "cloudflare") {
      const worker = join(project, ".cloudflare/output/v1/workers/default")
      assert.match(await text(join(worker, "assets/index.html")), /src="\/assets\/[^"]+\.js"/)
      assert.equal(JSON.parse(await text(join(worker, "worker.config.json"))).env.ASSETS.type, "assets")
      await verifyWorkerActions(project)
    }
  }
} finally {
  await browser.close()
  await rm(sandbox, { recursive: true, force: true })
}
