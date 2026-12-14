// Run after npm run build:docs. All navigation and downloads stay on the local preview.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import { chromium, webkit } from "playwright"
import { preview } from "vite-plus"

const root = fileURLToPath(new URL("../../examples/docs/", import.meta.url))
const entries = await readdir(root + "dist/docs", { withFileTypes: true })
const routes = ["/", "/docs", ...entries.filter((entry) => entry.isDirectory()).map(({ name }) => "/docs/" + name)]
const missing = "/docs/no-such-guide"

async function readDocuments(browser, baseURL, javaScriptEnabled) {
  const page = await browser.newPage({ baseURL, javaScriptEnabled })
  const errors = []
  page.on("pageerror", (error) => errors.push([page.url(), error.message]))
  const documents = new Map()
  for (const route of [...routes, missing]) {
    const response = await page.goto(route)
    assert.equal(response.status(), route === missing ? 404 : 200, route)
    if (javaScriptEnabled) await page.locator("html[data-enhanced]").waitFor({ timeout: 8000 })
    const documentInfo = await page.evaluate(() => ({
      headings: Array.from(document.querySelectorAll("h1"), (el) => el.textContent.trim()),
      ids: Array.from(document.querySelectorAll("[id]"), (el) => el.id),
      urls: Array.from(
        document.querySelectorAll("a[href], link[href], img[src], script[src]"),
        (el) => el.href ?? el.src,
      ),
    }))
    const { ids, headings } = documentInfo
    assert.equal(headings.length, 1, route + " must have one heading")
    assert.ok(headings[0], route + " needs a heading")
    assert.equal(new Set(ids).size, ids.length, route + " has duplicate IDs")
    if (route === missing) assert.match(headings[0], /page not found/i)
    documents.set(route, documentInfo)
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const overflow = await page.evaluate(async () => {
        await document.fonts.ready
        return document.documentElement.scrollWidth - document.documentElement.clientWidth
      })
      if (!javaScriptEnabled) {
        assert.equal(await page.locator(".enhanced:visible").count(), 0, `${route} exposes JS controls at ${width}px`)
      }
      assert.ok(overflow <= 0, `${route} overflows by ${overflow}px at ${width}px (JS enabled: ${javaScriptEnabled})`)
    }
  }
  await page.close()
  assert.deepEqual(errors, [])
  return documents
}

async function checkLinks(documents, baseURL) {
  const files = new Set()
  const linked = new Set()
  const { origin } = new URL(baseURL)
  for (const [source, { urls }] of documents) {
    for (const href of urls) {
      const url = new URL(href)
      if (url.origin !== origin) continue
      const path = url.pathname.replace(/\/$/, "") || "/"
      if (path === source || routes.includes(path)) {
        if (path !== source && source !== missing) linked.add(path)
        const fragment = decodeURIComponent(url.hash.slice(1))
        if (fragment) assert.ok(documents.get(path).ids.includes(fragment), `${source} links to missing ${href}`)
      } else {
        assert.ok(!path.startsWith("/docs/"), `${source} links to unknown page ${href}`)
        files.add(href)
      }
    }
  }
  for (const route of routes.slice(1)) assert.ok(linked.has(route), "Unlinked guide " + route)
  const downloads = new Set()
  for (const href of files) {
    const response = await fetch(href, { redirect: "error" })
    assert.equal(response.status, 200, href)
    const path = new URL(href).pathname
    if (path.startsWith("/downloads/")) {
      const bytes = new Uint8Array(await response.arrayBuffer())
      assert.deepEqual(bytes.slice(0, 2), Uint8Array.of(0x1f, 0x8b), "Expected gzip archive at " + path)
      downloads.add(path)
    } else await response.body?.cancel()
  }
  const archives = (await readdir(root + "dist/downloads")).filter((name) => name.endsWith(".tgz"))
  assert.ok(archives.length > 0, "No downloadable packages found")
  for (const name of archives) assert.ok(downloads.has("/downloads/" + name), "Unlinked download " + name)
  console.log(`Checked ${documents.size} documents and ${files.size} local files including ${downloads.size} downloads`)
}

async function checkNavigation(browser, baseURL, documents) {
  const page = await browser.newPage({ baseURL })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text())
  })
  const ready = async (target) => {
    await page.waitForURL(new URL(target, baseURL).href)
    const title = documents.get(target.split("#")[0]).headings[0]
    await page.getByRole("heading", { level: 1, name: title, exact: true }).waitFor()
  }
  const search = async (query, target) => {
    await page.keyboard.press("Control+k")
    const input = page.locator("#search-input")
    await input.fill(query)
    await input.press("Enter")
    await ready(target)
    await page.locator("#doc-search").waitFor({ state: "hidden" })
  }

  await page.goto("/")
  await page.locator("html[data-enhanced]").waitFor()
  const result = page.locator("#trail-result")
  await page.locator("#trail-url").fill("/trails/Rio?view=map")
  assert.match(await result.textContent(), /name = Rio.*view = map/)
  await page.getByRole("button", { name: "Invalid", exact: true }).click()
  assert.match(await result.textContent(), /^Invalid/)
  await page.getByRole("button", { name: "No match", exact: true }).click()
  assert.match(await result.textContent(), /^NotFound/)
  const documentRequests = []
  page.on("request", (request) => {
    if (request.isNavigationRequest()) documentRequests.push(request.url())
  })
  const quickStart = "/docs/quick-start"
  const section = "/docs/components#keyed-list"
  await search("Quick start", quickStart)
  const download = page.waitForEvent("download")
  await page.getByRole("link", { name: "Download the starter" }).click()
  assert.match((await download).suggestedFilename(), /^trail-notes-.*\.tgz$/)
  await search("Keep votes when the order changes", section)
  await page.waitForFunction(() => {
    const heading = document.querySelector("#keyed-list h2")
    const y = heading?.getBoundingClientRect().top
    return y >= 0 && y < innerHeight
  })
  await page.goBack()
  await ready(quickStart)
  await page.goForward()
  await ready(section)
  assert.deepEqual(documentRequests, [], "Search and history should keep the current document")
  assert.deepEqual(errors, [])
}

async function checkReader(browser, baseURL) {
  const page = await browser.newPage({ baseURL })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copied = text
        },
      },
    })
  })
  await page.goto("/docs/")
  await page.locator("html[data-enhanced]").waitFor()
  assert.equal(await page.locator("h1").textContent(), "Introduction")
  // A control's spoken name starts with the words people see on it, so voice users can say them.
  const mismatched = await page.evaluate(() =>
    [...document.querySelectorAll("button[aria-label], a[aria-label]")]
      .filter((el) => el.checkVisibility())
      .map((el) => {
        const shown = el.cloneNode(true)
        for (const hidden of shown.querySelectorAll('[aria-hidden="true"]')) hidden.remove()
        return [el.getAttribute("aria-label"), shown.textContent.trim().replace(/\s+/g, " ")]
      })
      .filter(([label, text]) => text !== "" && !label.toLowerCase().startsWith(text.toLowerCase().replace(/…$/, ""))))
  assert.deepEqual(mismatched, [])
  await page.getByRole("button", { name: "Copy as Markdown" }).click()
  const markdown = await page.evaluate(() => window.copied)
  assert.ok(markdown.startsWith("# Introduction\n"))
  assert.ok(markdown.includes("### Match a URL"))
  assert.ok(markdown.includes(new URL("/docs/quick-start", baseURL).href))
  await page.getByRole("button", { name: "Copy src/trail.ts", exact: true }).click()
  assert.equal(await page.evaluate(() => window.copied), await page.locator("#first-route pre code").textContent())
  await page.locator('.toc a[href="#match-a-url"]').click()
  await page.locator('.toc a[aria-current="location"][href="#match-a-url"]').waitFor()
  await page.getByRole("button", { name: "Notes", exact: true }).click()
  assert.match(await page.locator("#trail-result").textContent(), /name = Tatacoa.*view = notes/)

  const nav = page.locator(".sidebar")
  await nav.locator("summary", { hasText: "Architecture" }).click()
  await nav.getByRole("link", { name: "Request lifecycle" }).click()
  await page.waitForURL("**/docs/request-lifecycle")
  await nav.locator('details[open] a[aria-current="page"][href="/docs/request-lifecycle"]').waitFor()
  await page.setViewportSize({ width: 360, height: 740 })
  await page.locator(".mobile-nav > summary").click()
  await page.locator(".mobile-nav").getByRole("link", { name: "Services and layers" }).click()
  await page.waitForURL("**/docs/services")
  await page.locator(".toc-mobile summary").click()
  await page.locator('.toc-mobile a[href="#city-controls"]').click()
  await page.waitForURL("**/docs/services#city-controls")
  await page.waitForFunction(() => {
    const menu = document.querySelector(".toc-mobile")
    const heading = document.querySelector("#city-controls h3").getBoundingClientRect()
    return !menu.open && heading.top >= menu.getBoundingClientRect().bottom && heading.bottom <= innerHeight
  })
  await page.reload()
  await page.waitForFunction(() => {
    const heading = document.querySelector("#city-controls h3").getBoundingClientRect()
    return (
      heading.top >= document.querySelector(".toc-mobile").getBoundingClientRect().bottom &&
      heading.bottom <= innerHeight
    )
  })
  assert.deepEqual(errors, [])
  await page.close()
}

// Exercise the archive a reader downloads outside any workspace resolution.
async function checkStarter() {
  const directory = await mkdtemp(join(tmpdir(), "adeptus-quick-start-"))
  try {
    const downloads = join(root, "dist/downloads")
    const starter = (await readdir(downloads)).find((file) => /^trail-notes-.*\.tgz$/.test(file))
    assert.ok(starter, "Missing starter archive")
    execFileSync("tar", ["-xzf", join(downloads, starter), "--strip-components=1"], { cwd: directory })
    const npm = (...args) => execFileSync("npm", args, { cwd: directory, stdio: "inherit" })
    // preview() sets NODE_ENV=production, but the starter build needs Vite and TypeScript.
    npm("install", "--include=dev", "--prefer-offline", "--no-fund", "--no-audit")
    npm("run", "typecheck")
    npm("run", "build")
    const env = { ...process.env, HOST: "127.0.0.1", PORT: "0" }
    delete env.ORIGIN
    const app = spawn(process.execPath, ["dist/server/start.mjs"], {
      cwd: directory,
      env,
      stdio: ["ignore", "pipe", "inherit"],
    })
    const closed = once(app, "close")
    const timeout = setTimeout(() => app.kill("SIGKILL"), 45_000)
    try {
      const lines = createInterface({ input: app.stdout })
      let baseURL
      for await (const line of lines) {
        const port = /listening on port (\d+)/.exec(line)
        if (port) {
          baseURL = "http://127.0.0.1:" + port[1]
          break
        }
      }
      assert.ok(baseURL, "The built starter exited before announcing its port")
      for (const engine of [chromium, webkit]) {
        const browser = await engine.launch()
        try {
          const page = await browser.newPage({ baseURL })
          page.setDefaultTimeout(8000)
          const errors = []
          page.on("pageerror", error => errors.push(error.message))
          const home = await page.goto("/")
          assert.equal(home.status(), 200)
          assert.match(await home.text(), /<h1>Trail notes<\/h1>/)
          await page.locator("html[data-app-ready]").waitFor()
          const requests = []
          page.on("request", request => {
            if (request.isNavigationRequest()) requests.push(request.url())
          })
          await page.getByRole("link", { name: "Calima" }).click()
          await page.waitForURL("**/trails/Calima")
          const detail = page.getByRole("heading", { name: "Notes for Calima" })
          await detail.waitFor()
          assert.deepEqual(requests, [], "Hydrated links should keep the document")
          const response = await page.reload()
          assert.equal(response.status(), 200)
          assert.match(await response.text(), /<h1>Notes for Calima<\/h1>/)
          await page.locator("html[data-app-ready]").waitFor()
          assert.equal(await page.title(), "Notes for Calima · Trail notes")
          await detail.waitFor()
          await page.goBack()
          await page.getByRole("heading", { name: "Trail notes" }).waitFor()
          assert.deepEqual(errors, [])
          console.log(engine.name(), "passed the standalone SSR quick start")
        } finally {
          await browser.close()
        }
      }
    } finally {
      app.kill("SIGTERM")
      const [code] = await closed
      clearTimeout(timeout)
      assert.equal(code, 0)
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

const server = await preview({ root, preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" })
try {
  const baseURL = server.resolvedUrls.local[0]
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const documents = await readDocuments(browser, baseURL, false)
      if (engine === chromium) await checkLinks(documents, baseURL)
      await readDocuments(browser, baseURL, true)
      await checkNavigation(browser, baseURL, documents)
      await checkReader(browser, baseURL)
      console.log(engine.name(), "passed static pages, 404, responsive layout, search and history")
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}

await checkStarter()
