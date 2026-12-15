import assert from "node:assert/strict"
import { readFile, writeFile } from "node:fs/promises"
import { chromium } from "playwright"

assert.ok(process.argv[2], "Pass the URL printed by alchemy dev")
const url = new URL("/public-demo/", process.argv[2]).href
const view = new URL("./src/catalog.view.ts", import.meta.url)
const original = await readFile(view, "utf8")
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const response = await page.goto(url)
  assert.equal(response?.status(), 200)
  const revision = (await response.text()).match(/D1 · ([a-f0-9]{16})/)?.[1]
  assert.ok(revision, "Missing D1 catalog revision in the HTML")
  const endpoint = await fetch(new URL("_data/list?args=%7B%7D", url))
  assert.equal(endpoint.status, 200)
  assert.ok((await endpoint.text()).includes(revision))
  await page.locator("html[data-app-ready]").waitFor()
  await page.getByRole("heading", { name: "USD markets" }).waitFor()
  const before = await page.evaluate(() => performance.timeOrigin)
  await writeFile(view, original.replace("USD markets", "USD markets · Alchemy test"))
  await page.getByRole("heading", { name: "USD markets · Alchemy test" }).waitFor({ timeout: 15000 })
  await page
    .getByText("D1 · " + revision)
    .first()
    .waitFor()
  assert.equal(await page.evaluate(() => performance.timeOrigin), before, "HMR reloaded the document")
  const updated = await fetch(url)
  assert.equal(updated.status, 200)
  assert.match(await updated.text(), /USD markets · Alchemy test/)
  console.log(`SSR + D1 (${revision}) + endpoint + hydration + browser and Worker HMR passed`)
} finally {
  await writeFile(view, original)
  await browser.close()
}
