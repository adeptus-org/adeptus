// Run after npm run build:docs. All navigation and downloads stay on the local preview.
import assert from "node:assert/strict"
import { readFile, readdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { Journal } from "@adeptus/core"
import { chromium, webkit } from "playwright"
import { preview } from "vite-plus"

const root = fileURLToPath(new URL("../../website/", import.meta.url))
const entries = await readdir(root + "dist/docs", { withFileTypes: true })
const api = (await readdir(root + "dist/api", { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name === "index.html")
  .map((entry) => "/api" + entry.parentPath.slice((root + "dist/api").length).replaceAll("\\", "/"))
const routes = [
  "/",
  "/docs",
  ...entries.filter((entry) => entry.isDirectory()).map(({ name }) => "/docs/" + name),
  ...api.map((path) => path.replace(/\/$/, "") || "/api"),
]
const missing = "/docs/no-such-guide"
const sitemap = await readFile(root + "dist/sitemap.xml", "utf8")
const locations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])
const origin = new URL(process.env.DOCS_ORIGIN ?? locations[0]).origin
const absolute = (route) => new URL(route, origin).href
assert.deepEqual(locations.sort(), routes.map(absolute).sort(), "The sitemap must list each public document once")
assert.ok((await readFile(root + "dist/robots.txt", "utf8")).includes("Sitemap: " + absolute("/sitemap.xml")))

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
      title: document.title,
      canonicals: Array.from(document.querySelectorAll('link[rel="canonical"]'), (link) => link.href),
      socialUrl: document.querySelector('meta[property="og:url"]')?.content,
      socialTitle: document.querySelector('meta[property="og:title"]')?.content,
      image: document.querySelector('meta[property="og:image"]')?.content,
      card: document.querySelector('meta[name="twitter:card"]')?.content,
      headings: Array.from(document.querySelectorAll("h1"), (el) => el.textContent.trim()),
      ids: Array.from(document.querySelectorAll("[id]"), (el) => el.id),
      urls: Array.from(
        document.querySelectorAll("a[href], link[href], img[src], script[src]"),
        (el) => el.href ?? el.src,
      ),
    }))
    const { ids, headings } = documentInfo
    assert.deepEqual(documentInfo.canonicals, route === missing ? [] : [absolute(route)], route)
    if (route !== missing) {
      assert.equal(documentInfo.socialUrl, absolute(route))
      assert.equal(documentInfo.socialTitle, documentInfo.title)
      assert.equal(documentInfo.image, absolute("/social.jpg"))
      assert.equal(documentInfo.card, "summary_large_image")
    }
    assert.equal(headings.length, 1, route + " must have one heading")
    assert.ok(headings[0], route + " needs a heading")
    assert.equal(new Set(ids).size, ids.length, route + " has duplicate IDs")
    if (route === "/api/core/journal-events") {
      const events = Journal.RouterEvent.members.map((event) => "Journal." + event.fields._tag.schema.literal)
      assert.deepEqual(new Set(ids.filter((id) => id.startsWith("Journal."))), new Set(events), route)
    }
    if (route === missing) assert.match(headings[0], /page not found/i)
    documents.set(route, documentInfo)
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const overflow = await page.evaluate(async () => {
        await document.fonts.ready
        return document.documentElement.scrollWidth - document.documentElement.clientWidth
      })
      if (!javaScriptEnabled) {
        assert.equal(await page.locator(".enhanced:visible").count(), 0, `${route} exposes JS controls at ${width}px`)
      }
      assert.ok(overflow <= 0, `${route} overflows by ${overflow}px at ${width}px (JS enabled: ${javaScriptEnabled})`)
      // A table scrolls in its own box, so the page does not overflow when one of its
      // columns takes the room of the others: each column keeps room to be read.
      const squeezed = await page.evaluate(() =>
        [...document.querySelectorAll(".ref-table td")]
          .filter((cell) => cell.getBoundingClientRect().width < 48)
          .map((cell) => cell.textContent.trim().slice(0, 60)),
      )
      assert.deepEqual(squeezed, [], `${route} squeezes table columns at ${width}px`)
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
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), absolute(target.split("#")[0]))
    assert.equal(await page.locator('meta[property="og:title"]').getAttribute("content"), await page.title())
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
  assert.equal(await page.locator("h1").textContent(), "A full-stack framework built for agents.")
  assert.equal(await page.locator("#trail-url").count(), 0)
  await page.getByRole("link", { name: "See the MCP trace" }).click()
  await page.waitForURL("**/#runtime-mcp")
  await page.getByText("Inspect the MCP trace", { exact: true }).click()
  assert.match(await page.locator("#runtime-mcp pre").innerText(), /bottleneck.millis[\s\S]*simulatedMillis/)
  const demo = page.locator(".navigation-demo")
  const choose = async (name) => demo.getByRole("button", { name, exact: true }).click()
  for (const [timing, history, previous] of [
    ["Open C now", "A → C", "A"],
    ["Wait for B, then open C", "A → B → C", "B"],
  ]) {
    await demo.locator('[data-page="B"][data-state="pending"]').waitFor()
    assert.equal(await demo.locator("code").textContent(), "A")
    await choose(timing)
    await demo.locator('[data-page="C"][data-state="current"]').waitFor()
    assert.equal(await demo.locator("code").textContent(), history)
    await choose("Back")
    await demo.locator(`[data-page="${previous}"][data-state="current"]`).waitFor()
    assert.equal(page.url(), new URL("/#runtime-mcp", baseURL).href)
    await choose("Try again")
  }
  const documentRequests = []
  page.on("request", (request) => {
    if (request.isNavigationRequest()) documentRequests.push(request.url())
  })
  const quickStart = "/docs/quick-start"
  const section = "/docs/components#keyed-list"
  await search("Quick start", quickStart)
  const download = page.waitForEvent("download")
  await page.getByRole("link", { name: "core", exact: true }).click()
  assert.match((await download).suggestedFilename(), /^adeptus-core-.*\.tgz$/)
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
  await page.goto("/")
  await page.locator("html[data-enhanced]").waitFor()
  await page.getByRole("button", { name: "Copy install command" }).click()
  assert.equal(await page.evaluate(() => window.copied), "npm create adeptus@latest")
  assert.equal(
    await page.getByRole("link", { name: "GitHub" }).getAttribute("href"),
    "https://github.com/adeptus-org/adeptus",
  )
  const image = await page.evaluate(async () => {
    const card = new Image()
    card.src = new URL(document.querySelector('meta[property="og:image"]').content).pathname
    await card.decode()
    return [card.naturalWidth, card.naturalHeight]
  })
  assert.deepEqual(image, [1200, 630])
  await page.goto("/docs/")
  await page.locator("html[data-enhanced]").waitFor()
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), absolute("/docs"))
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
      .filter(([label, text]) => text !== "" && !label.toLowerCase().startsWith(text.toLowerCase().replace(/…$/, ""))),
  )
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

  const result = page.locator("#trail-result")
  await page.locator("#trail-url").fill("/trails/Rio?view=map")
  assert.match(await result.textContent(), /name = Rio.*view = map/)
  await page.getByRole("button", { name: "Invalid", exact: true }).click()
  assert.match(await result.textContent(), /^Invalid/)
  await page.getByRole("button", { name: "No match", exact: true }).click()
  assert.match(await result.textContent(), /^NotFound/)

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

// A guide's sections load with its page and search, never with the scripts every page
// runs: those carry the guides' titles and summaries only.
async function checkScripts() {
  const html = await readFile(root + "dist/docs/quick-start/index.html", "utf8")
  const pending = [...html.matchAll(/<script\b[^>]*\bsrc="\/assets\/([^"]+\.js)"/g)].map(([, file]) => file)
  const loaded = new Map()
  while (pending.length) {
    const file = pending.pop()
    if (loaded.has(file)) continue
    const text = await readFile(root + "dist/assets/" + file, "utf8")
    loaded.set(file, text)
    for (const [, imported] of text.matchAll(/(?:from|import)\s*["`]\.\/([\w.-]+\.js)["`]/g)) pending.push(imported)
  }
  assert.ok(loaded.size > 0, "The guide page runs no script")
  const pages = root + "src/generated/guides/page/"
  for (const name of await readdir(pages)) {
    const guide = JSON.parse(await readFile(pages + name, "utf8"))
    for (const { id, body } of guide.sections) {
      const words = /[A-Za-z][A-Za-z ]{40,}/.exec(body)?.[0]
      if (!words) continue
      for (const [file, text] of loaded) assert.ok(!text.includes(words), `${file} carries ${guide.slug}#${id}`)
    }
  }
  console.log(`Checked that the ${loaded.size} scripts every page runs leave out the guides' sections`)
}

const server = await preview({ root, preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" })
try {
  await checkScripts()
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
