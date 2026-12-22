// Run after npm run build:docs. All navigation and downloads stay on the local preview.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Journal } from "@adeptus/core"
import { chromium, webkit } from "playwright"
import { preview, runnerImport } from "vite-plus"

const root = fileURLToPath(new URL("../../website/", import.meta.url))

// Check the rendered copy against the packages and starter a reader installs.
async function checkReleaseDocs() {
  const read = (path) => readFile(root + path, "utf8")
  const { version } = JSON.parse(await read("package.json"))
  const quickStart = await read("dist/docs/quick-start.md")
  const expected = []
  for (const pkg of ["core", "ui", "devtools"]) {
    const name = "@adeptus/" + pkg
    const manifest = JSON.parse(await readFile(new URL(import.meta.resolve(name + "/package.json")), "utf8"))
    assert.equal(manifest.version, version, name)
    for (const [path, entry] of Object.entries(manifest.exports)) {
      if (path !== "./internal" && entry.types) expected.push(name + path.slice(1))
    }
    const archive = `adeptus-${pkg}-${version}.tgz`
    assert.ok(quickStart.includes("/downloads/" + archive), archive)
  }
  const index = JSON.parse(await read("src/generated/api/index.json"))
  const modules = index.filter((item) => item.module !== "journal-events")
  assert.deepEqual(modules.map((item) => item.specifier).sort(), expected.sort())
  assert.ok((await read("dist/llms.txt")).includes("Documentation for version " + version))
  assert.ok((await read("dist/docs/comparison.md")).includes("Adeptus " + version), "Comparison version")

  async function listedNames(guide, section, column) {
    const { sections } = JSON.parse(await read("src/generated/guides/page/" + guide + ".json"))
    const { rows } = sections.find(({ id }) => id === section).table
    return rows.flatMap((row) => Array.from(row[column].matchAll(/`([^`]+)`/g), ([, name]) => name)).sort()
  }
  const others = ["@adeptus/ui/primitive", "@adeptus/ui/lint"]
  const controls = expected.filter((name) => name.startsWith("@adeptus/ui/") && !others.includes(name))
  assert.deepEqual(
    await listedNames("ui", "available-primitives", 1),
    controls.map((name) => name.slice("@adeptus/ui/".length)),
  )
  const { module } = await runnerImport(root + "../packages/adeptus-devtools/src/McpTools.ts", { configFile: false })
  assert.deepEqual(await listedNames("agents", "tools", 0), module.toolLabels.map((tool) => tool.name).sort())

  const directory = await read("dist/docs/directory-structure.md")
  const starter = await mkdtemp(join(tmpdir(), "adeptus-docs-"))
  try {
    const generator = root + "../packages/create-adeptus/"
    assert.equal(JSON.parse(await readFile(generator + "package.json", "utf8")).version, version)
    execFileSync(process.execPath, [generator + "index.mjs", starter, "--template", "app"])
    for (const file of await readdir(join(starter, "src"))) {
      assert.ok(directory.includes(file), "Missing starter file in directory guide: " + file)
    }
  } finally {
    await rm(starter, { recursive: true, force: true })
  }
}

await checkReleaseDocs()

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
    if (javaScriptEnabled) await page.locator("html[data-app-ready]").waitFor({ timeout: 8000 })
    const documentInfo = await page.evaluate(() => ({
      title: document.title,
      canonicals: Array.from(document.querySelectorAll('link[rel="canonical"]'), (link) => link.href),
      socialUrl: document.querySelector('meta[property="og:url"]')?.content,
      socialTitle: document.querySelector('meta[property="og:title"]')?.content,
      image: document.querySelector('meta[property="og:image"]')?.content,
      imageAlt: document.querySelector('meta[property="og:image:alt"]')?.content,
      twitterImage: document.querySelector('meta[name="twitter:image"]')?.content,
      twitterAlt: document.querySelector('meta[name="twitter:image:alt"]')?.content,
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
      const image = new URL(documentInfo.image)
      assert.equal(image.origin + image.pathname, absolute("/social.jpg"))
      assert.match(image.search, /^\?v=[a-f0-9]{12}$/)
      assert.equal(documentInfo.twitterImage, documentInfo.image)
      assert.equal(documentInfo.twitterAlt, documentInfo.imageAlt)
      assert.equal(documentInfo.card, "summary_large_image")
    }
    assert.equal(headings.length, 1, route + " must have one heading")
    assert.ok(headings[0], route + " needs a heading")
    assert.equal(new Set(ids).size, ids.length, route + " has duplicate IDs")
    if (route === "/") {
      const copy = await page.locator(".hero-copy p").textContent()
      assert.equal(documentInfo.imageAlt, "Adeptus · " + headings[0])
      assert.equal(await page.locator('meta[property="og:description"]').getAttribute("content"), copy)
      assert.equal(await page.locator('meta[name="twitter:description"]').getAttribute("content"), copy)
      assert.deepEqual(await page.locator(".home-content > section > h2, .runtime-copy > h2").allTextContents(), [
        "How Adeptus works",
        "A built-in cache that tracks dependencies",
        "Trace a click through the app",
        "Get started",
        "How does Adeptus compare?",
      ])
      assert.deepEqual(
        await page
          .getByRole("list", { name: "Design principles" })
          .locator("a")
          .evaluateAll((links) => links.map((link) => link.pathname)),
        ["/docs/routes", "/docs/services", "/docs/navigation"],
      )
      assert.equal(await page.getByRole("link", { name: "Compare frameworks" }).getAttribute("href"), "#compare")
      assert.deepEqual(await page.locator("#query-dependencies dd").allTextContents(), [
        "Refresh now",
        "Refresh on next visit",
        "Keep cached",
      ])
      const tables = page.locator("#compare table")
      const frameworks = ["Adeptus", "Next.js", "Remix 3", "TanStack Start"]
      assert.equal(await tables.count(), 4)
      assert.equal(await tables.getByText("React Server Components").count(), 0)
      for (const [i, title] of [
        "Routing and rendering",
        "Data and storage",
        "DevTools and AI",
        "Agent tools",
      ].entries()) {
        const products =
          title !== "Agent tools"
            ? frameworks
            : ["Adeptus MCP", "Next.js MCP", "Chrome DevTools MCP", "TanStack WebMCP"]
        assert.deepEqual(await tables.nth(i).locator('th[scope="col"]:visible').allTextContents(), [title, ...products])
      }
      const feature = (name) =>
        tables.locator("tbody tr").filter({ has: page.getByRole("rowheader", { name, exact: true }) })
      assert.match(await feature("Runtime MCP endpoint").locator("td").first().textContent(), /__adeptus\/mcp/)
      assert.match(await feature("Runtime MCP endpoint").locator("td").nth(1).textContent(), /_next\/mcp/)
      assert.match(await feature("Browser WebMCP").locator("td").first().textContent(), /Four read-only tools/)
      assert.match(await feature("Custom DevTools panels").locator("td").last().textContent(), /Plugin API/)
      assert.match(await feature("Browser navigation").locator("td").nth(2).textContent(), /Built in Navigation API/)
      assert.match(await feature("In-memory navigation").locator("td").last().textContent(), /Built in Memory history/)
      assert.deepEqual(
        await feature("Persist reads in Web Storage")
          .locator(".support-mark")
          .evaluateAll((marks) => marks.map((mark) => mark.dataset.kind)),
        ["built", "custom", "custom", "extra"],
      )
      assert.match(
        await feature("Export a router recording to Vitest").locator("td").first().textContent(),
        /In-memory replay/,
      )
      assert.equal(await page.locator("#compare .learn").getAttribute("href"), "/docs/comparison#scope")
      assert.equal(await page.locator(".section-eyebrow, .hero-label").count(), 0)
    }
    if (route === "/docs") {
      const links = page.locator("#why-adeptus li strong > a")
      assert.equal(await links.count(), 6)
      assert.equal(await links.first().getAttribute("href"), "/docs/screen-first")
    }
    if (route === "/docs/screen-first") {
      assert.ok(
        await page
          .locator("article strong code")
          .filter({ hasText: /^query$/ })
          .count(),
      )
    }
    if (route === "/docs/http") {
      assert.equal(
        await page.getByRole("link", { name: "Status codes", exact: true }).getAttribute("href"),
        "/docs/server-rendering#status-codes",
      )
    }
    if (route === "/api/core/index") {
      const example = page.locator('[id="Query.tag"] pre code').filter({ hasText: "// Simple tag:" })
      assert.match(await example.textContent(), /Query\.tag\("projects"\)\n\n\/\/ Parameterized tag/)
    }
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
      if (route === "/" && width === 320) {
        assert.ok(await page.locator("#agent-prompt pre code").isVisible())
        assert.equal(await page.locator(".hero .button-primary").getAttribute("href"), "#agent-prompt")
        assert.ok(
          await page
            .locator("#agent-prompt pre")
            .evaluate((node) => node.scrollHeight > node.clientHeight && node.scrollWidth === node.clientWidth),
        )
        const groups = page.locator("#compare .matrix")
        const frameworks = groups.first()
        const agents = groups.last()
        // The picker needs scripts; without them each group compares the first product.
        for (const name of javaScriptEnabled ? ["Next.js", "Remix 3", "TanStack Start"] : ["Next.js"]) {
          if (javaScriptEnabled) {
            await frameworks.getByRole("combobox").click()
            await page.getByRole("option", { name, exact: true }).click()
          }
          assert.deepEqual(await frameworks.locator("thead th:visible").allTextContents(), [
            "Routing and rendering",
            "Adeptus",
            name,
            "Data and storage",
            "Adeptus",
            name,
            "DevTools and AI",
            "Adeptus",
            name,
          ])
        }
        if (javaScriptEnabled) {
          await agents.getByRole("combobox").click()
          await page.getByRole("option", { name: "Chrome DevTools MCP", exact: true }).click()
        }
        assert.deepEqual(await agents.locator("thead th:visible").allTextContents(), [
          "Agent tools",
          "Adeptus MCP",
          javaScriptEnabled ? "Chrome DevTools MCP" : "Next.js MCP",
        ])
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      }
      if (route === "/" && width === 1440) {
        assert.equal(await page.locator("#compare thead th:visible").count(), 20)
      }
      if (route === "/" && width === 768) {
        const wrapped = await page.locator(".top-nav a").evaluateAll((links) =>
          links
            .filter((link) => {
              const range = document.createRange()
              range.selectNodeContents(link)
              return range.getClientRects().length > 1
            })
            .map((link) => link.textContent),
        )
        assert.deepEqual(wrapped, [], "Tablet navigation labels should fit on one line")
      }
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
  await page.locator("html[data-app-ready]").waitFor()
  assert.equal(await page.locator("h1").textContent(), "A full-stack framework built for agents.")
  assert.equal(await page.locator("#trail-url").count(), 0)
  assert.equal(await page.locator(".navigation-demo").count(), 0)
  assert.equal(
    await page.getByRole("link", { name: "Quick start", exact: true }).first().getAttribute("href"),
    "/docs/quick-start",
  )
  await page.getByRole("link", { name: "See the MCP trace" }).click()
  await page.waitForURL("**/#runtime-mcp")
  await page.getByText("Inspect the MCP trace", { exact: true }).click()
  assert.match(await page.locator("#runtime-mcp pre").innerText(), /bottleneck.millis[\s\S]*simulatedMillis/)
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
  await page.goto("/docs/testing#interrupt-navigation")
  await page.locator("html[data-app-ready]").waitFor()
  const demo = page.locator(".navigation-demo")
  const choose = async (name) => demo.getByRole("button", { name, exact: true }).click()
  assert.ok(await demo.getByRole("radio", { name: "When ready" }).isChecked())
  for (const [mode, timing, history, previous] of [
    ["When ready", "Open C now", "A → C", "A"],
    ["Immediate", "Open C now", "A → B → C", "B"],
    ["Immediate", "Wait for B, then open C", "A → B → C", "B"],
    ["When ready", "Wait for B, then open C", "A → B → C", "B"],
  ]) {
    await demo.getByRole("radio", { name: mode }).check()
    const state = mode === "Immediate" ? "current" : "pending"
    await demo.locator(`[data-page="B"][data-state="${state}"]`).filter({ hasText: "Loading" }).waitFor()
    assert.equal(await demo.locator("code").textContent(), mode === "Immediate" ? "A → B" : "A")
    await choose(timing)
    await demo.locator('[data-page="C"][data-state="current"]').waitFor()
    assert.equal(await demo.locator("code").textContent(), history)
    await choose("Back")
    await demo.locator(`[data-page="${previous}"][data-state="current"]`).waitFor()
    assert.equal(page.url(), new URL("/docs/testing#interrupt-navigation", baseURL).href)
    await choose("Try again")
  }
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
  await page.locator("html[data-app-ready]").waitFor()
  const prompt = page.locator("#agent-prompt pre code")
  const start = page.getByRole("link", { name: "Start with an agent" })
  const copyPrompt = page.locator("#agent-prompt button[data-copy]")
  assert.ok(await prompt.isVisible())
  assert.equal(await page.locator(".hero + .home-content > section:first-child").getAttribute("id"), "why-ai")
  assert.equal(await page.locator("#agent-prompt + #compare").count(), 1)
  const sizes = () =>
    page
      .locator(".hero, .hero-art, #agent-prompt, #why-ai")
      .evaluateAll((nodes) => nodes.map((node) => [node.offsetTop, node.offsetWidth, node.offsetHeight]))
  await page.evaluate(() => document.fonts.ready)
  const before = await sizes()
  await start.click()
  await page.waitForURL("**/#agent-prompt")
  await page.waitForFunction(() => {
    const title = document.querySelector("#prompt-title").getBoundingClientRect()
    return title.top >= 0 && title.bottom <= innerHeight
  })
  await copyPrompt.click()
  assert.deepEqual(await sizes(), before)
  const copied = await page.evaluate(() => window.copied)
  assert.match(copied, /npm create --yes adeptus@latest my-app -- --template app.*npm install/s)
  assert.match(copied, /AGENTS.md.*typed route.*npm run typecheck.*npm test.*Adeptus MCP/s)
  await page.getByRole("button", { name: "Copy install command" }).click()
  assert.equal(await page.evaluate(() => window.copied), "npm create adeptus@latest")
  assert.equal(await prompt.textContent(), copied)
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error("Clipboard disabled")
    }
  })
  await copyPrompt.click()
  await prompt.waitFor({ state: "visible" })
  assert.equal(await page.evaluate(() => window.getSelection().toString()), copied)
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
  await page.locator("html[data-app-ready]").waitFor()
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
  await nav.getByRole("button", { name: "Architecture" }).click()
  await nav.getByRole("link", { name: "Request lifecycle" }).click()
  await page.waitForURL("**/docs/request-lifecycle")
  await nav.locator('.nav-group[data-open] a[aria-current="page"][href="/docs/request-lifecycle"]').waitFor()
  await page.setViewportSize({ width: 360, height: 740 })
  await page.getByRole("button", { name: "Documentation menu" }).click()
  await page.locator(".mobile-nav").getByRole("link", { name: "Services and layers" }).click()
  await page.waitForURL("**/docs/services")
  await page.getByRole("button", { name: "On this page" }).click()
  await page.locator('.toc-mobile a[href="#city-controls"]').click()
  await page.waitForURL("**/docs/services#city-controls")
  await page.waitForFunction(() => {
    const menu = document.querySelector(".toc-mobile")
    const heading = document.querySelector("#city-controls h3").getBoundingClientRect()
    return (
      !menu.hasAttribute("data-open") &&
      heading.top >= menu.getBoundingClientRect().bottom &&
      heading.bottom <= innerHeight
    )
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
