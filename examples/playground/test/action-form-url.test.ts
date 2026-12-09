import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { chromium } from "playwright"
import { expect, it } from "vite-plus/test"

it("a deep-linked edit page reports its failed POST while preserving the URL and history", async () => {
  const server = await createServer({ root: fileURLToPath(new URL("..", import.meta.url)), server: { host: "127.0.0.1", port: 0 }, logLevel: "error" })
  await server.listen()
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(4000)
    const origin = server.resolvedUrls!.local[0]
    const href = new URL("projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/editar?from=catalog", origin).href
    await page.goto(href)
    const edit = page.locator('input[name="title"]')
    await edit.fill("Título de prueba")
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
