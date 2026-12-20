// An edit of a page's view in development is drawn in place: the dev server's client
// swaps the app's pages (`App.replace`), and what the reader typed, the scroll and the
// components' state stay. An edit of a route's data reloads the page. The dev server and
// the browser run in a plain Node process, over the built plugin.
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { expect, it } from "vitest"

const packageDir = fileURLToPath(new URL("../..", import.meta.url))
const plugin = new URL("../../dist/vite.js", import.meta.url).href
const vite = new URL("../../../../node_modules/vite/dist/vite/node/index.js", import.meta.url).href
const playwright = new URL("../../../../node_modules/playwright/index.mjs", import.meta.url).href

const note = (heading: string, word: string) => `
import { Effect, Schema } from "effect"
import { Page } from "@adeptus/core/web"
import { Counter } from "./counter"
export const note = Page.define({
  path: "/notes/:id",
  params: { id: Schema.String },
  load: { success: Schema.String, run: ({ params }) => Effect.succeed(${JSON.stringify(word)} + " " + params.id) },
  ssr: true,
  view: (page, ui) => ui.el("article", {},
    ui.el("h1", {}, ${JSON.stringify(heading)} + " " + page.data),
    ui.el("input", { name: "q" }),
    Counter(ui, {}),
    ui.el("div", { style: "height: 3000px" }, "tall"),
  ),
})
`

// A machine without Playwright's Chromium (`npx playwright install chromium`) cannot run it.
it.skipIf(!existsSync(chromium.executablePath()))(
  "draws a view edit over the page, keeping what is typed, the scroll and state; a data edit reloads",
  { timeout: 240_000 },
  async ({ onTestFinished }) => {
    // Inside the package, so that the project resolves the framework and effect.
    const root = await mkdtemp(join(packageDir, ".hot-pages-"))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    await mkdir(join(root, "src"))
    await writeFile(
      join(root, "index.html"),
      `<!doctype html><html><head><meta charset="utf-8"></head><body>
<main id="view"><!--router-view--></main><script type="module" async src="/__adeptus/client.js"></script><!--router-tail--></body></html>`,
    )
    await writeFile(
      join(root, "src/counter.ts"),
      `
import { Page } from "@adeptus/core/web"
export const Counter = Page.component({ state: () => 0 },
  (_props, _services, { el, state }) => el("button", { on: { click: () => state.update((n) => n + 1) } }, String(state.value)))
`,
    )
    await writeFile(join(root, "src/note.ts"), note("First", "note"))
    await writeFile(
      join(root, "src/app.ts"),
      `
import { App } from "@adeptus/core/web"
import { note } from "./note"
export const app = App.define({ pages: [note] })
`,
    )
    await writeFile(
      join(root, "probe.mjs"),
      `
    import { writeFile } from "node:fs/promises"
    import { createServer } from ${JSON.stringify(vite)}
    import { adeptus } from ${JSON.stringify(plugin)}
    import { chromium } from ${JSON.stringify(playwright)}
    const server = await createServer({
      root: ${JSON.stringify(root)}, configFile: false, logLevel: "error",
      plugins: [adeptus()], server: { host: "127.0.0.1", port: 0 },
    })
    await server.listen()
    // Saves a file and waits until the dev server's watcher tells it, saving again if it
    // does not: a watcher drops a change that follows another of the same file within
    // a few milliseconds (Linux tells each write more than once), which no editor does.
    const save = async (file, text) => {
      for (let attempt = 0; attempt < 40; attempt++) {
        const heard = new Promise((resolve) => {
          const told = (path) => {
            if (path !== file) return
            server.watcher.off("change", told)
            resolve(true)
          }
          server.watcher.on("change", told)
          setTimeout(() => {
            server.watcher.off("change", told)
            resolve(false)
          }, 250)
        })
        await writeFile(file, text)
        if (await heard) return
      }
      throw new Error("The watcher never told the change of " + file)
    }
    const browser = await chromium.launch()
    const out = {}
    try {
      const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
      // A dev server's first transforms, its file watcher and HMR run in real time: a
      // loaded machine stretches them, hence a minute for each step.
      page.setDefaultTimeout(60000)
      const logs = []
      page.on("console", (message) => logs.push(message.type() + ": " + message.text()))
      page.on("pageerror", (error) => logs.push("error: " + error.message))
      out.logs = logs
      await page.goto(server.resolvedUrls.local[0] + "notes/7")
      await page.waitForSelector("html[data-app-ready]")
      await page.fill("input", "draft")
      await page.click("button")
      await page.click("button")
      await page.evaluate(() => { scrollTo(0, 900); window.__kept = document.querySelector("input") })
      await page.waitForFunction(() => scrollY === 900)
      await save(${JSON.stringify(join(root, "src/note.ts"))}, ${JSON.stringify(note("Second", "note"))})
      await page.waitForFunction(() => document.querySelector("h1")?.textContent === "Second note 7", null, { timeout: 60000 })
      out.view = await page.evaluate(() => ({
        sameInput: document.querySelector("input") === window.__kept,
        value: document.querySelector("input").value,
        count: document.querySelector("button").textContent,
        scroll: scrollY,
      }))
      await save(${JSON.stringify(join(root, "src/note.ts"))}, ${JSON.stringify(note("Second", "changed"))})
      await page.waitForFunction(() => document.querySelector("h1")?.textContent === "Second changed 7", null, { timeout: 60000 })
      out.data = await page.evaluate(() => ({ kept: window.__kept !== undefined, value: document.querySelector("input").value }))
    } catch (error) {
      out.error = String(error)
      out.h1 = await browser.contexts()[0]?.pages()[0]?.evaluate(() => document.querySelector("h1")?.textContent).catch(() => null)
    } finally {
      await browser.close()
      await server.close()
    }
    console.log("RESULT " + JSON.stringify(out))
  `,
    )
    const run = spawnSync(process.execPath, [join(root, "probe.mjs")], {
      encoding: "utf8",
      cwd: root,
      timeout: 220_000,
    })
    const line = run.stdout.split("\n").find((one) => one.startsWith("RESULT "))
    expect(line, run.stdout + run.stderr).toBeDefined()
    const result = JSON.parse(line!.slice("RESULT ".length))
    expect(result.error, JSON.stringify(result)).toBeUndefined()
    expect(result.view).toEqual({ sameInput: true, value: "draft", count: "2", scroll: 900 })
    // The route's data changed: the document was loaded again, and nothing of it stayed.
    expect(result.data).toEqual({ kept: false, value: "" })
  },
)
