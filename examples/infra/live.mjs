import assert from "node:assert/strict"
import { chromium } from "playwright"

const [market, playground, docs] = process.argv.slice(2).map((url) => new URL(url))
assert.ok(market && playground && docs, "Pass Market, Playground and Docs URLs from the Alchemy deployment")
const guide = await fetch(new URL("/docs/quick-start", docs))
assert.equal(guide.status, 200)
assert.match(await guide.text(), /Quick start/i)
const missing = await fetch(new URL("/missing-adeptus-page", docs))
assert.equal(missing.status, 404)
await missing.body?.cancel()
console.log("Docs served the prerendered guide and a 404")
const browser = await chromium.launch()
try {
  const catalog = await browser.newPage()
  const document = await catalog.goto(new URL("/public-demo/", market).href)
  assert.equal(document.status(), 200)
  const html = await document.text()
  const revision = html.match(/D1 · ([a-f0-9]{16})/)?.[1]
  assert.ok(revision, "Expected D1 catalog revision in the document")
  assert.ok(!html.includes("__ROUTER_NONCE__"))
  const list = await catalog.request.get(new URL("/public-demo/_data/list?args=%7B%7D", market).href)
  assert.equal(list.status(), 200)
  assert.ok((await list.text()).includes(revision))
  await catalog.locator("html[data-app-ready]").waitFor()
  console.log("Market hydrated and served D1 revision", revision)

  const editor = await browser.newPage()
  const href = new URL("/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d/edit", playground).href
  const response = await editor.goto(href)
  assert.equal(response.status(), 200)
  await editor.waitForFunction(() => document.querySelector("#mode")?.textContent)
  const input = editor.locator('input[name="title"]')
  const original = await input.inputValue()
  const title = "QA " + crypto.randomUUID().slice(0, 8)
  await input.fill(title)
  const submission = editor.waitForResponse((res) => res.url() === href && res.request().method() === "POST")
  await editor.getByRole("button", { name: "Save", exact: true }).evaluate((button) => button.click())
  const saved = await submission
  assert.equal(saved.status(), 200)
  assert.equal(saved.headers()["x-adeptus-action-timing"], undefined)
  assert.match(saved.headers()["content-type"], /application\/vnd\.adeptus\.action\+json/)
  await editor.reload()
  assert.equal(await input.inputValue(), title)
  const visitor = await browser.newPage({ javaScriptEnabled: false })
  await visitor.goto(href)
  assert.equal(await visitor.locator('input[name="title"]').inputValue(), original)
  console.log("Playground persisted a rename across reload and isolated a second visitor")
} finally {
  await browser.close()
}
