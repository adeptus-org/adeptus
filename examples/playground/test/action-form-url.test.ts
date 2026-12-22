import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { createServer, type ViteDevServer } from "vite"
import { chromium, webkit, type Browser } from "playwright"
import { startSsr } from "@adeptus/core/vite"
import { afterAll, beforeAll, expect, it } from "vite-plus/test"

// A dev server, a browser and the server's first transforms run in real time, which a
// loaded machine stretches: each is started once for the file, and each step has a
// budget for a busy machine, met at once on an idle one.
const root = fileURLToPath(new URL("..", import.meta.url))
const step = 30_000
const budget = 90_000

const started: { dev?: ViteDevServer; ssr?: Awaited<ReturnType<typeof startSsr>>; browser?: Browser } = {}
beforeAll(async () => {
  // A cache of its own: another dev server on this root optimizes into the default one.
  started.dev = await createServer({
    root,
    cacheDir: "node_modules/.vite-test-action-form-url",
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
  })
  await started.dev.listen()
  started.ssr = await startSsr({ root, port: 0, host: "127.0.0.1" })
  started.browser = await chromium.launch()
}, budget)
afterAll(async () => {
  await started.browser?.close()
  await started.dev?.close()
  await started.ssr?.close()
})

// A machine without Playwright's browsers (`npx playwright install chromium webkit`) cannot run them.
const browserIt = it.skipIf(![chromium, webkit].every((engine) => existsSync(engine.executablePath())))

const devPage = async (path: string) => {
  const page = await started.browser!.newPage()
  page.setDefaultTimeout(step)
  const href = new URL(path, started.dev!.resolvedUrls!.local[0]).href
  return { page, href }
}

browserIt(
  "a deep-linked edit page reports its failed POST while preserving the URL and history",
  async () => {
    const { page, href } = await devPage("projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/edit?from=catalog")
    try {
      await page.goto(href)
      const edit = page.locator('input[name="title"]')
      await edit.fill("Test title")
      await page
        .locator('#scenario-panel [role=radio][data-value="action"]')
        .evaluate((radio) => (radio as HTMLButtonElement).click())
      const previousLength = await page.evaluate(() => history.length)
      const response = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/title"))
      await page.locator('button[value="rename"]').evaluate((button) => (button as HTMLButtonElement).click())
      const failed = await response
      expect(failed.ok()).toBe(false)
      expect(page.url()).toBe(href)
      expect(await page.evaluate(() => history.length)).toBe(previousLength)
      const returned = (await failed.json()) as { message: string }
      await expect.poll(() => page.locator(".action-status").innerText(), { timeout: step }).toBe(returned.message)
    } finally {
      await page.close()
    }
  },
  budget,
)

browserIt(
  "traces a successful enhanced rename through the discovered server writer in local DevTools",
  async () => {
    const { page, href } = await devPage("projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/edit")
    try {
      await page.goto(href)
      await page.locator('input[name="title"]').fill("Test title")
      const previousLength = await page.evaluate(() => history.length)
      const [saved] = await Promise.all([
        page.waitForResponse((r) => r.request().method() === "POST" && r.url() === href),
        page.locator('button[value="rename"]').evaluate((button) => (button as HTMLButtonElement).click()),
      ])
      expect(saved.status()).toBe(200)
      const timing = await saved.headerValue("x-adeptus-action-timing")
      expect(timing).toBeTruthy()
      expect(timing).not.toContain("Test title")
      expect(JSON.parse(timing!).phases).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ phase: "validation" }),
          expect.objectContaining({ phase: "service" }),
          expect.objectContaining({ phase: "encode" }),
        ]),
      )
      expect(page.url()).toBe(href)
      expect(await page.evaluate(() => history.length)).toBe(previousLength)
    } finally {
      await page.close()
    }
  },
  budget,
)

for (const engine of [chromium, webkit]) {
  browserIt(
    `a native rename can be corrected after a 422 and read back after the 303 in ${engine.name()}`,
    async () => {
      const browser = await engine.launch()
      try {
        const origin = `http://127.0.0.1:${started.ssr!.port}`
        const href = origin + "/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/edit"
        const page = await browser.newPage({ javaScriptEnabled: false })
        page.setDefaultTimeout(step)
        const posts: number[] = []
        page.on("response", (res) => {
          if (res.request().method() === "POST") posts.push(res.status())
        })
        await page.goto(href)
        await page.locator('input[name="title"]').fill(" ")
        await page.getByRole("button", { name: "Save" }).click()
        const editable = page.locator('input[name="title"][aria-invalid=true]')
        expect(await editable.inputValue()).toBe(" ")
        expect(await page.getByRole("alert").isVisible()).toBe(true)
        await editable.fill("Corrected title")
        // The field and the URL read the same before the form is answered as after: wait
        // for the answer and for the page it redirects to. A click waits for the navigation
        // it starts only when the browser has scheduled it by the time the click returns,
        // which WebKit on a busy machine had not.
        const answered = page.waitForResponse((res) => res.request().method() === "POST")
        const redirected = page.waitForResponse((res) => res.request().method() === "GET" && res.url() === href)
        await page.getByRole("button", { name: "Submit" }).click()
        await answered
        await redirected
        await page.waitForLoadState()
        expect(await page.locator('input[name="title"]').inputValue()).toBe("Corrected title")
        expect(page.url()).toBe(href)
        expect(posts).toEqual([422, 303])
        const stored = await page.request.get(origin + "/api/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d")
        expect((await stored.json()).title).toBe("Corrected title")
      } finally {
        await browser.close()
      }
    },
    budget,
  )
}
