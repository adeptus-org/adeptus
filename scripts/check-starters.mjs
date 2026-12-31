// Install both archives outside the workspace. Use each project's own Vite.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { readdirSync, readFileSync, realpathSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { pathToFileURL } from "node:url"
import { chromium } from "playwright"
import { npmSpawn, npmSync } from "./npm.mjs"
import { packRelease, releaseArchives } from "./pack-release.mjs"

// The real path: on Windows the temporary folder can be an 8.3 short name (GitHub's
// runners give C:\Users\RUNNER~1\...), and Vitest, reached by both spellings of the
// same folder, loads itself twice; tests then register where `vp test` never looks.
const sandbox = realpathSync.native(await mkdtemp(join(tmpdir(), "adeptus-starters-")))
const browser = await chromium.launch()
const install = ["install", "--prefer-offline", "--no-fund", "--no-audit"]

/** Where a project has Vitest installed: every node_modules/vitest under its tree. */
const vitestCopies = (project) => {
  const found = []
  // A folder that holds packages: a node_modules, or a scope (@name) inside one.
  const holdsPackages = (rel) => rel.endsWith("node_modules") || /node_modules\/@[^/]+$/.test(rel)
  const visit = (dir, rel) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const path = rel === "" ? entry.name : rel + "/" + entry.name
      if (entry.name === "vitest" && rel.endsWith("node_modules")) found.push(path)
      // Into a node_modules, and from one into its packages and scopes; not their files.
      else if (entry.name === "node_modules" || holdsPackages(rel)) visit(join(dir, entry.name), path)
    }
  }
  visit(project, "")
  return found.sort()
}
/** Removes a folder once this process has exited and let go of the files it loaded:
 * a detached Node that tries each half second, for a minute. */
const removeAfterExit = (folder) => {
  const retry = `
    const { rmSync } = require("node:fs")
    let left = 120
    const attempt = () => {
      try {
        rmSync(process.argv[1], { recursive: true, force: true })
      } catch (error) {
        if (--left > 0) setTimeout(attempt, 500)
      }
    }
    attempt()
  `
  spawn(process.execPath, ["-e", retry, folder], { detached: true, stdio: "ignore", windowsHide: true }).unref()
}
// A dev server started in this process sets NODE_ENV=development. Run each npm
// script with the environment a user's shell would give it.
const shell = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_ENV"))
// A command that never ends fails here, by name, rather than at the job's time limit:
// the slowest, an install on Windows, takes about two minutes.
const npm = (cwd, ...args) => npmSync(args, { cwd, stdio: "inherit", env: shell(), timeout: 10 * 60_000 })
const text = (file) => readFile(file, "utf8")
const deep = "/trails/Calima"
// Gzipped JavaScript of the app template's client build. Raise it deliberately.
// Effect 4.2.1 added about 760 gzipped bytes to the client (149,273 with 4.2.0), and
// drawing what follows RouterStatus with the screen about 310 more (150,346). A page's head
// that follows services and a component that a control can redraw added 13 to 150,495.
// Sharing a read made after an invalidation with the refresh of the screen added about 180, and
// RouterStatus.refresh about 310 (150,997). Letting a live feed refresh a query without
// losing the read under way added 689 (151,286). Loading again what
// hangs when its page is opened again added 158 (151,444). Keeping a followed list's
// unchanged rows added 37 (151,481), and taking the running load's answer when only
// what a query read changed, when that load reads the very answer that changed it,
// added 379 (151,860). Keeping that query's inputs while the load runs, so that a
// change the load does not receive still makes it old, added 146 (152,006).
// Sharing a document's reads only between levels with the same services added about 120, telling
// the text a browser found before the page ran about 100, and letting a hot update's routes and
// forms stand for the running ones about 180 (152,405). Keeping the server's page on screen
// while its expired answer is read again added 130 (152,535).
// Effect 4.2.2 added 835 (153,370). Keeping a page's refresh from the app's own reads, and its
// answer for later visits, added about 230, and drawing the failure of an immediate page about
// 50 (153,426). The starter's own `Progress`, in a layout, added about 1,200 (154,622), and
// `RouterStatus.failure` with its notice about 50 (154,674).
// Drawing the failure of a page that can no longer be drawn added about 380 (155,093),
// and ending that page's loads and falling back on the app's error view about 370 (155,466).
const clientBudget = 155_500

async function exercise(project, template, mode) {
  const { createServer, preview } = await import(pathToFileURL(join(project, "node_modules/vite-plus/dist/index.js")))
  const listen = { host: "127.0.0.1", port: 0 }
  const config = { root: project, logLevel: "error", server: listen, preview: listen }
  const server = mode === "dev" ? await (await createServer(config)).listen() : await preview(config)
  const site = template === "static"
  const page = await browser.newPage({ javaScriptEnabled: !site })
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text())
  })
  try {
    const origin = new URL(server.resolvedUrls.local[0]).origin
    const doc = await page.goto(origin + deep)
    assert.equal(doc.status(), 200)
    if (template !== "spa") {
      // The page may reload right away (Vite optimizing dependencies on a first visit),
      // which drops the navigation's body: ask the server for the document itself.
      const fetched = await page.request.get(origin + deep)
      const html = await fetched.text()
      assert.match(html, /<h1[^>]*>Notes for Calima<\/h1>/)
      assert.match(html, /<title>Notes for Calima<\/title>/)
      if (site && mode === "preview") assert.doesNotMatch(html, /<script\b|router-state/)
      if (!site && mode === "preview") {
        // The nonce is per response: the one that sent this HTML.
        const csp = fetched.headers()["content-security-policy"]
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
      await page.evaluate(() => {
        window.currentDocument = document
      })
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
  // A Streamable HTTP MCP session: initialize once, then call tools within it.
  let session
  let id = 0
  const mcp = async (message) => {
    const response = await page.request.post(origin + "/__adeptus/mcp", {
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(session !== undefined && { "mcp-session-id": session, "mcp-protocol-version": "2025-11-25" }),
      },
      data: message,
    })
    assert.ok(response.ok(), "The DevTools MCP answered " + response.status())
    session ??= response.headers()["mcp-session-id"]
    const text = await response.text()
    if (text === "") return undefined
    if (!response.headers()["content-type"]?.includes("text/event-stream")) return JSON.parse(text)
    return JSON.parse(
      text
        .split("\n")
        .find((line) => line.startsWith("data: "))
        .slice(6),
    )
  }
  await mcp({
    jsonrpc: "2.0",
    id: ++id,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "qa-starters", version: "1" } },
  })
  await mcp({ jsonrpc: "2.0", method: "notifications/initialized" })
  const call = async (name, args = {}) => {
    const { result } = await mcp({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } })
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
  const files = readdirSync(assets).filter((file) => file.endsWith(".js"))
  const size = files.reduce((total, file) => total + gzipSync(readFileSync(join(assets, file))).length, 0)
  console.log("Client JavaScript", size, "bytes gzipped")
  assert.ok(size <= clientBudget, "The app client grew to " + size + " gzipped bytes")
  for (const file of files)
    assert.doesNotMatch(readFileSync(join(assets, file), "utf8"), /__adeptus\/mcp|adeptus-devtools/)
}

function rejectBuild(project, expected) {
  const result = npmSpawn(["run", "build"], { cwd: project, encoding: "utf8", env: shell() })
  assert.notEqual(result.status, 0)
  assert.match(result.stdout + result.stderr, expected)
}

/** A new project passes its own lint. A link joined by hand fails it, and so does a control
 * drawn by hand where the template installs @adeptus/ui. */
async function verifyLint(project, inspected) {
  npm(project, "run", "lint")
  const file = join(project, "src/raw.ts")
  const code = `import { Page } from "@adeptus/core/web"

export const Save = Page.component({}, (_, __, ui) => ui.el("button", {}, "Save"))
export const Trail = Page.component({}, ({ name }: { name: string }, _, ui) => ui.el("a", { href: "/trails/" + name }))
export const read = () => document.querySelector("button")
`
  await writeFile(file, code)
  const result = npmSpawn(["run", "lint"], { cwd: project, encoding: "utf8", env: shell() })
  assert.notEqual(result.status, 0)
  const output = result.stdout + result.stderr
  assert.match(output, /no-built-href[\s\S]*page\.href/)
  if (inspected) {
    assert.match(output, /no-raw-control[\s\S]*Button from @adeptus\/ui\/button/)
    assert.match(output, /no-imperative-dom[\s\S]*querySelector/)
  }
  await rm(file)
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
  await writeFile(file, source.replace("ssr: true,", "ssr: false,"))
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
  await writeFile(
    join(project, "src/entry.server.ts"),
    `
    import { createServerEntry } from "@adeptus/core/server"
    import { app } from "./app"
    export { pagePaths } from "./app"
    export const { render } = createServerEntry(app, {
      headers: () => ({ "cache-control": "private, no-store" }),
    })
  `,
  )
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
  // In a process of its own, as a Worker or another host loads it: this one already
  // loaded (and the closed preview disposed) the server entry at the same URL.
  const answered = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    const host = await import(${JSON.stringify(pathToFileURL(join(project, "dist/server/fetch.mjs")).href)})
    const page = await host.fetch(new Request(${JSON.stringify("https://example.org" + deep)}))
    const head = await host.fetch(new Request("https://example.org/", { method: "HEAD" }))
    console.log(JSON.stringify({ status: page.status, html: await page.text(), headBody: head.body !== null }))
    process.exit(0)
  `,
    ],
    { cwd: project, encoding: "utf8" },
  )
  const { status, html, headBody } = JSON.parse(answered.trim().split("\n").at(-1))
  assert.equal(status, 200)
  assert.match(html, /<h1[^>]*>Notes for Calima<\/h1>/)
  assert.equal(headBody, false)
}

// Run the installed examples in an isolated starter, including its generated entry.
async function verifyGuide(project, fileName, check) {
  const guide = await text(join(project, "node_modules/@adeptus/core/skills/adeptus-fullstack", fileName))
  for (const [, file, code] of guide.matchAll(/^```ts\n\/\/ src\/([\w.]+\.ts)\n([\s\S]*?)\n```$/gm)) {
    await writeFile(join(project, "src", file), code)
  }
  npm(project, "run", "typecheck")
  const { createServer } = await import(pathToFileURL(join(project, "node_modules/vite-plus/dist/index.js")))
  const server = await (
    await createServer({
      root: project,
      logLevel: "error",
      server: { host: "127.0.0.1", port: 0 },
    })
  ).listen()
  try {
    await check(new URL(server.resolvedUrls.local[0]).origin)
  } finally {
    await server.close()
  }
}

async function verifyFormControls(origin) {
  for (const javaScriptEnabled of [false, true]) {
    const page = await browser.newPage({ javaScriptEnabled })
    page.setDefaultTimeout(15_000)
    try {
      const profile = origin + "/profile"
      await page.goto(profile)
      if (javaScriptEnabled) await page.waitForSelector("html[data-app-ready]")
      const field = page.getByRole("textbox", { name: "Display name" })
      const save = page.getByRole("button", { name: "Save" })
      assert.ok(await field.getAttribute("data-slot"))
      assert.ok(await save.getAttribute("data-slot"))
      assert.equal(await save.getAttribute("type"), "submit")
      await field.fill("Ada")
      const [posted] = await Promise.all([
        page.waitForResponse((response) => response.url() === profile && response.request().method() === "POST"),
        save.click(),
      ])
      assert.equal(posted.status(), javaScriptEnabled ? 200 : 303)
      if (javaScriptEnabled) {
        assert.deepEqual(await posted.json(), { _tag: "Success", value: "Ada" })
        const warning = page.waitForEvent("console", (message) => message.text().includes("POST without an intent"))
        await field.evaluate((input) => input.form.requestSubmit())
        assert.match((await warning).text(), /requestSubmit\(button\)/)
      }
    } finally {
      await page.close()
    }
  }
  console.log("Passed UI form controls with and without JavaScript")
}

async function verifyLiveEvents(origin) {
  const page = await browser.newPage()
  page.setDefaultTimeout(15_000)
  try {
    const report = origin + "/report"
    assert.match(await (await page.request.get(report)).text(), />Ready</)
    const resumed = await page.request.get(origin + "/live/report", { headers: { "Last-Event-ID": "1" } })
    assert.match(resumed.headers()["content-type"], /text\/event-stream/)
    const body = await resumed.text()
    assert.match(body, /All checks passed/)
    assert.doesNotMatch(body, /Reading results/)
    await page.addInitScript(() => {
      window.feeds = []
      window.EventSource = class extends EventSource {
        constructor(url, options) {
          super(url, options)
          if (url === "/live/report") window.feeds.push(this)
        }
      }
    })
    await page.goto(report)
    await page.waitForSelector("html[data-app-ready]")
    const watch = page.getByRole("button", { name: "Watch report" })
    assert.ok(await watch.getAttribute("data-slot"))
    assert.equal(await page.evaluate(() => window.feeds.length), 0)
    await watch.click()
    await page.getByText("All checks passed", { exact: true }).waitFor()
    await page.waitForFunction(() => window.feeds[0].readyState === EventSource.CLOSED)
    // Keep the second read pending between retries until its owning page leaves.
    await page.route("**/live/report", (route) =>
      route.fulfill({
        contentType: "text/event-stream",
        body: 'retry: 60000\nevent: Progress\ndata: {"_tag":"Progress","text":"Waiting"}\n\n',
      }),
    )
    await watch.click()
    await page.getByText("Waiting", { exact: true }).waitFor()
    await watch.click()
    assert.equal(await page.evaluate(() => window.feeds.length), 2)
    await page.getByRole("link", { name: "Home" }).click()
    await page.getByRole("heading", { name: "Home" }).waitFor()
    await page.waitForFunction(() => window.feeds[1]?.readyState === EventSource.CLOSED)
    await page.goBack()
    await page.getByText("Ready", { exact: true }).waitFor()
    await page.route("**/live/report", (route) =>
      route.fulfill({
        contentType: "text/event-stream",
        body: 'event: Done\ndata: {"_tag":"Progress","text":"Bad event"}\n\n',
      }),
    )
    await watch.click()
    await page.getByText("Invalid report", { exact: true }).waitFor()
    await page.waitForFunction(() => window.feeds[2]?.readyState === EventSource.CLOSED)
    const automatic = origin + "/live-report"
    assert.match(await (await page.request.get(automatic)).text(), />Ready</)
    await page.unroute("**/live/report")
    await page.route("**/live/report", (route) =>
      route.fulfill({
        contentType: "text/event-stream",
        body: 'retry: 60000\nevent: Progress\ndata: {"_tag":"Progress","text":"Watching"}\n\n',
      }),
    )
    await page.goto(automatic)
    await page.getByText("Watching", { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.feeds.length), 1)
    await page.getByRole("link", { name: "Home" }).click()
    await page.getByRole("heading", { name: "Home" }).waitFor()
    await page.waitForFunction(() => window.feeds[0]?.readyState === EventSource.CLOSED)
    await page.goBack()
    await page.getByText("Watching", { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.feeds.length), 2)
    console.log("Passed live event rendering, decoding, resume, automatic start and cleanup on navigation")
  } finally {
    await page.close()
  }
}

async function verifyWorkerActions(project) {
  const worker = join(project, ".cloudflare/output/v1/workers/default")
  const file = join(project, "src/app.ts")
  const source = await text(file)
  await writeFile(
    file,
    'import { FormAction } from "@adeptus/core"\n' +
      source.replace(
        "const home = Page.define({",
        `export const home = Page.define({
    actions: { save: FormAction.define({
      input: Schema.Struct({ title: Schema.String }), success: Schema.String, error: Schema.Never,
    }) },`,
      ),
  )
  await writeFile(
    join(project, "src/app.server.ts"),
    `
    import { Context, Layer } from "effect"
    export class Prefix extends Context.Service<Prefix, string>()("worker/Prefix") {}
    export const services = Layer.succeed(Prefix, "worker-")
  `,
  )
  await writeFile(
    join(project, "src/save.actions.server.ts"),
    `
    import { Effect } from "effect"
    import { ServerActions } from "@adeptus/core/server"
    import { home } from "./app"
    import { Prefix } from "./app.server"

    export default ServerActions.forPage(home, {
      save: ({ input }) => Effect.map(Prefix, value => value + input.title),
    })
  `,
  )
  npm(project, "run", "typecheck")
  npm(project, "run", "build")
  const bundle = pathToFileURL(join(worker, "bundle/index.js"))
  const { default: generated } = await import(bundle)
  const post = () =>
    new Request("https://example.org/", {
      method: "POST",
      headers: { origin: "https://example.org", accept: "application/vnd.adeptus.action+json" },
      body: new URLSearchParams({ intent: "save", title: "saved" }),
    })
  const response = await generated.fetch(post(), {}, {})
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { _tag: "Success", value: "worker-saved" })

  await writeFile(
    join(project, "src/entry.server.ts"),
    `
    export const render = async () => new Response("manual")
    export const handleRequest = async () => new Response("manual")
  `,
  )
  npm(project, "run", "typecheck")
  npm(project, "run", "build")
  bundle.search = "manual"
  const { default: manual } = await import(bundle)
  assert.equal(await (await manual.fetch(post(), {}, {})).text(), "manual")
}

try {
  const packages = process.env.ADEPTUS_RELEASE_DIR
    ? releaseArchives(process.env.ADEPTUS_RELEASE_DIR)
    : packRelease(sandbox)
  await writeFile(join(sandbox, "package.json"), JSON.stringify({ private: true }))
  npm(sandbox, ...install, packages["create-adeptus"])
  // The generator's own entry, as its bin runs it: a .bin shim is a batch file on Windows.
  const create = (...args) =>
    execFileSync(process.execPath, [join(sandbox, "node_modules/create-adeptus/index.mjs"), ...args], {
      encoding: "utf8",
    })
  const help = create("--help")
  assert.doesNotMatch(help, /--core/)
  assert.match(help, /Node\.js/)
  for (const template of ["app", "static", "spa", "cloudflare"]) {
    const project = join(sandbox, template)
    create(project, "--template", template, "--core", packages["@adeptus/core"])
    assert.match(help, new RegExp("^  " + template + " +[A-Z]", "m"))
    const guide = await text(join(project, "README.md"))
    assert.ok(guide.includes("Adeptus `" + template + "` template"))
    assert.match(guide, /npm run typecheck/)
    assert.equal(guide.includes("npm run deploy"), template === "cloudflare")
    assert.equal(guide.includes("npm start"), template === "app")
    const agents = await text(join(project, "AGENTS.md"))
    assert.match(agents, /node_modules\/@adeptus\/core\/AGENTS\.md/)
    assert.match(agents, /skills\/adeptus-core\/SKILL\.md/)
    for (const command of ["npm run dev", "npm run typecheck", "npm test", "npm run build"])
      assert.ok(agents.includes(command))
    assert.equal(await text(join(project, "CLAUDE.md")), "@AGENTS.md\n")
    const manifest = JSON.parse(await text(join(project, "package.json")))
    assert.equal(
      manifest.engines.node,
      template === "cloudflare" ? "^22.23.0 || ^24.22.0 || ^26.15.1" : "^22.18.0 || ^24.11.0 || >=26.15.1",
    )
    assert.deepEqual(manifest.overrides, { vite: "$vite", vitest: "$vitest" })
    const inspected = template === "app" || template === "spa" || template === "cloudflare"
    assert.equal(!!manifest.devDependencies["@adeptus/devtools"], inspected)
    assert.equal(!!manifest.dependencies["@adeptus/ui"], inspected)
    assert.equal(manifest.devDependencies["@adeptus/ui"], undefined)
    assert.equal(readdirSync(project).includes(".mcp.json"), inspected)
    if (inspected) {
      const mcp = JSON.parse(await text(join(project, ".mcp.json")))
      assert.equal(mcp.mcpServers.adeptus.url, "http://localhost:5173/__adeptus/mcp")
    }
    assert.equal(
      readdirSync(join(project, "src")).includes("app.server.ts"),
      template === "app" || template === "cloudflare",
    )
    if (template === "static") await addTrail(project)
    else assert.doesNotMatch(await text(join(project, "src/app.ts")), /pagePaths/)
    npm(project, ...install)
    assert.equal(manifest.scripts.prepare, "adeptus init --optional")
    execFileSync("git", ["init", "--quiet"], { cwd: project })
    for (const agent of [".agents", ".claude"]) {
      const folder = agent + "/skills/"
      // Exercise directory matching even on hosts where the installed skills are symlinks.
      if (!inspected) {
        execFileSync("git", ["check-ignore", "--no-index", folder + "adeptus-ui/"], { cwd: project })
      }
      const ignored = execFileSync(
        "git",
        [
          "check-ignore",
          "--no-index",
          folder + "adeptus-core",
          folder + ".adeptus-core.target",
          folder + "adeptus-company-conventions/SKILL.md",
        ],
        { cwd: project, encoding: "utf8" },
      )
      assert.deepEqual(ignored.trim().split(/\r?\n/), [folder + "adeptus-core", folder + ".adeptus-core.target"])
    }
    for (const agent of [".agents", ".claude"]) {
      const skills = join(project, agent, "skills")
      for (const name of ["core", "routing", "interactions", "data", "fullstack", "verify"]) {
        const skill = "adeptus-" + name
        assert.equal(
          realpathSync(join(skills, skill, "SKILL.md")),
          realpathSync(join(project, "node_modules/@adeptus/core/skills", skill, "SKILL.md")),
        )
      }
      assert.equal(readdirSync(skills).includes("adeptus-ui"), inspected)
    }
    // One Vitest in the whole tree: @effect/vitest declares its tests with the copy it
    // imports, and `vp test` runs the one Vite+ depends on.
    assert.deepEqual(vitestCopies(project), ["node_modules/vitest"])
    npm(project, "run", "typecheck")
    await verifyLint(project, inspected)
    npm(project, "test")
    if (template !== "cloudflare") await exercise(project, template, "dev")
    npm(project, "run", "build")
    if (template !== "cloudflare") await exercise(project, template, "preview")
    if (template === "static") {
      await verifyStatic(project)
      npm(project, ...install, packages["@adeptus/ui"])
      npm(project, "run", "prepare")
      for (const agent of [".agents", ".claude"]) {
        const folder = agent + "/skills/"
        const paths = [folder + "adeptus-ui", folder + ".adeptus-ui.target"]
        assert.ok(readdirSync(join(project, folder)).includes("adeptus-ui"))
        const ignored = execFileSync("git", ["check-ignore", "--no-index", ...paths], {
          cwd: project,
          encoding: "utf8",
        })
        assert.deepEqual(ignored.trim().split(/\r?\n/), paths)
      }
    }
    if (template === "spa") await verifyClientBoundary(project)
    if (template === "app") checkClientBudget(project)
    if (template === "app") {
      await verifyFetch(project)
      await verifyGuide(project, "references/live-events.md", verifyLiveEvents)
      // The starter's trail tests supply no report service to their test routers.
      await rm(join(project, "src/app.test.ts"))
      await rm(join(project, "src/server.test.ts"))
      // The generated client only checks refs on pages registered in the app.
      await writeFile(
        join(project, "src/app.ts"),
        `import { App } from "@adeptus/core/web"
import { shell } from "./sidebar"
export { queries } from "./sidebar"
export const app = App.define({ pages: [shell] })`,
      )
      await writeFile(
        join(project, "src/app.server.ts"),
        `import { Effect } from "effect"
import { ReportList } from "./sidebar"
export const services = ReportList.toLayer(() => Effect.succeed(["Report"]))`,
      )
      npm(project, "run", "typecheck")
      await verifyGuide(project, "SKILL.md", verifyFormControls)
    }
    if (template === "cloudflare") {
      const worker = join(project, ".cloudflare/output/v1/workers/default")
      assert.match(await text(join(worker, "assets/index.html")), /src="\/assets\/[^"]+\.js"/)
      assert.equal(JSON.parse(await text(join(worker, "worker.config.json"))).env.ASSETS.type, "assets")
      await verifyWorkerActions(project)
    }
  }
} finally {
  // On Windows the script once stayed here, silent, until the job's time limit. If the
  // process is still alive in three minutes, say which stage it reached and what holds
  // it open. The timer does not keep a finished process alive.
  let stage = "closing the browser"
  setTimeout(() => {
    console.error("The starter QA did not end: it was " + stage + ". Still open:", process.getActiveResourcesInfo())
    process.exit(1)
  }, 3 * 60_000).unref()
  await browser.close()
  stage = "removing " + sandbox
  // This process imported each project's Vite+, native bindings included, and Windows
  // does not delete a library a live process has loaded. Retrying cannot help, and Node
  // retries at every level of the tree: five retries multiply into hours. Remove once;
  // what Windows refuses, a process that outlives this one removes.
  const removed = await rm(sandbox, { recursive: true, force: true }).then(
    () => true,
    (error) => {
      if (process.platform !== "win32") throw error
      return false
    },
  )
  if (!removed) removeAfterExit(sandbox)
  stage = "done, with something keeping the process alive"
}
