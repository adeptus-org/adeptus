import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { chromium, webkit } from "playwright"
import { startSsr } from "@adeptus/core/vite"
import { expect, it } from "vite-plus/test"

it("a deep-linked edit page reports its failed POST while preserving the URL and history", async () => {
  const server = await createServer({ root: fileURLToPath(new URL("..", import.meta.url)), server: { host: "127.0.0.1", port: 0 }, logLevel: "error" })
  await server.listen()
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    const origin = server.resolvedUrls!.local[0]
    const href = new URL("projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/edit?from=catalog", origin).href
    await page.goto(href)
    const edit = page.locator('input[name="title"]')
    await edit.fill("Test title")
    await page.locator('input[value="action"]').evaluate(input => (input as HTMLInputElement).click())
    const previousLength = await page.evaluate(() => history.length)
    const response = page.waitForResponse(r => r.request().method() === "POST" && r.url().includes("/title"))
    await page.locator('button[value="rename"]').evaluate(button => (button as HTMLButtonElement).click())
    const failed = await response
    expect(failed.ok()).toBe(false)
    expect(page.url()).toBe(href)
    expect(await page.evaluate(() => history.length)).toBe(previousLength)
    const returned = await failed.json() as { message: string }
    await expect.poll(() => page.locator(".action-status").innerText(), { timeout: 1000 }).toBe(returned.message)
  } finally {
    await browser.close()
    await server.close()
  }
}, 20000)

it("traces a successful enhanced rename through the discovered server writer in local DevTools", async () => {
  const server = await createServer({ root: fileURLToPath(new URL("..", import.meta.url)), server: { host: "127.0.0.1", port: 0 }, logLevel: "error" })
  await server.listen()
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    const href = new URL("projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/edit", server.resolvedUrls!.local[0]).href
    await page.goto(href)
    await page.locator('input[name="title"]').fill("Test title")
    const previousLength = await page.evaluate(() => history.length)
    const [saved] = await Promise.all([
      page.waitForResponse(r => r.request().method() === "POST" && r.url() === href),
      page.locator('button[value="rename"]').evaluate(button => (button as HTMLButtonElement).click()),
    ])
    expect(saved.status()).toBe(200)
    const timing = await saved.headerValue("x-adeptus-action-timing")
    expect(timing).toBeTruthy()
    expect(timing).not.toContain("Test title")
    expect(JSON.parse(timing!).phases).toEqual(expect.arrayContaining([
      expect.objectContaining({ phase: "validation" }),
      expect.objectContaining({ phase: "service" }),
      expect.objectContaining({ phase: "encode" }),
    ]))
    expect(page.url()).toBe(href)
    expect(await page.evaluate(() => history.length)).toBe(previousLength)
  } finally {
    await browser.close()
    await server.close()
  }
}, 20000)

for (const engine of [chromium, webkit]) {
  it(`a native rename can be corrected after a 422 and read back after the 303 in ${engine.name()}`, async () => {
    const server = await startSsr({ root: fileURLToPath(new URL("..", import.meta.url)), port: 0 })
    const browser = await engine.launch()
    try {
      const origin = `http://127.0.0.1:${server.port}`
      const href = origin + "/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/edit"
      const page = await browser.newPage({ javaScriptEnabled: false })
      const posts: number[] = []
      page.on("response", res => { if (res.request().method() === "POST") posts.push(res.status()) })
      await page.goto(href)
      await page.locator('input[name="title"]').fill(" ")
      await page.getByRole("button", { name: "Save" }).click()
      const editable = page.locator('input[name="title"][aria-invalid=true]')
      expect(await editable.inputValue()).toBe(" ")
      expect(await page.getByRole("alert").isVisible()).toBe(true)
      await editable.fill("Corrected title")
      await page.getByRole("button", { name: "Submit" }).click()
      expect(await page.locator('input[name="title"]').inputValue()).toBe("Corrected title")
      expect(page.url()).toBe(href)
      expect(posts).toEqual([422, 303])
      const stored = await page.request.get(origin + "/api/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d")
      expect((await stored.json()).title).toBe("Corrected title")
    } finally {
      await browser.close()
      await server.close()
    }
  }, 20000)
}
