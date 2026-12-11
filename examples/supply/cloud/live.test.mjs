import assert from "node:assert/strict"
import { test } from "node:test"
import { chromium } from "playwright"
import { supplyApiOrigin } from "./origin.ts"

const shop = process.env.SUPPLY_STOREFRONT_ORIGIN || "https://effect-router-supply.yo-617.workers.dev"
const api = process.env.SUPPLY_API_ORIGIN || supplyApiOrigin

test("a direct product document and a cold carousel click cross the API boundary", async (t) => {
  assert.notEqual(shop, api)
  const response = await fetch(new URL("/api/catalog", api), { headers: { Origin: shop } })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("access-control-allow-origin"), "*")
  assert.match(response.headers.get("server-timing"), /simulated;dur=0(?:$|,)/)
  const { products } = await response.json()
  const [first, second] = products
  const detailPath = (slug) => "/api/products/" + slug
  const firstAnswer = await fetch(new URL(detailPath(first.slug), api))
  assert.equal(firstAnswer.headers.get("cache-control"), "private, no-store")
  const firstDetail = await firstAnswer.json()
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ reducedMotion: "reduce" })
  page.setDefaultTimeout(15000)
  // Installed before the document: the title the HTML arrived with, and whether a
  // loading screen was ever drawn, so adoption is told apart from an equal re-render.
  await page.addInitScript(() => {
    const seen = (window.__supplyHydration = { title: null, loading: false })
    new MutationObserver(() => {
      seen.title ??= document.querySelector(".sy-product h1")
      if (
        [...document.querySelectorAll(".route-notice[role=status]")].some((node) =>
          node.textContent.includes("Loading"),
        )
      )
        seen.loading = true
    }).observe(document, { childList: true, subtree: true, characterData: true })
  })
  const documents = []
  const reads = []
  const errors = []
  page.on("pageerror", (err) => errors.push(err.message))
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents.push(request.url())
    if (new URL(request.url()).pathname.startsWith("/api/products/")) reads.push(request.url())
  })
  const document = await page.goto(new URL("/products/" + first.slug, shop).href)
  assert.equal(document.status(), 200)
  assert.ok((await document.text()).includes(firstDetail.description), "SSR contains the full product detail")
  await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
  assert.equal(await page.locator("meta[name=supply-api-origin]").getAttribute("content"), api)
  assert.deepEqual(reads, [], "hydration adopts the server's render of the uncacheable product without reading it")
  assert.deepEqual(
    await page.evaluate(() => {
      const seen = window.__supplyHydration
      return {
        sameTitle: seen.title !== null && seen.title === document.querySelector(".sy-product h1"),
        loading: seen.loading,
      }
    }),
    { sameTitle: true, loading: false },
  )
  await page.getByText("Menu", { exact: true }).click()
  await page.getByRole("button", { name: "Network lab" }).click()
  await page.waitForFunction(() => !document.querySelector("#network-profile").disabled)
  assert.equal(await page.locator("#network-profile").inputValue(), "real")
  const setting = page.waitForResponse((r) => r.url() === shop + "/api/network" && r.request().method() === "POST")
  await page.selectOption("#network-profile", "slow")
  assert.equal((await setting).status(), 200)
  await page.getByRole("button", { name: "Close network settings" }).click()
  const pending = page.waitForResponse((r) => new URL(r.url()).pathname === detailPath(second.slug))
  const thumbnail = page.locator(`[data-carousel-product="${second.slug}"]`)
  await thumbnail.click({ noWaitAfter: true })
  await page.locator(`[data-carousel-product="${second.slug}"][aria-busy="true"]`).waitFor()
  assert.equal(new URL(page.url()).pathname, "/products/" + first.slug)
  assert.equal(await page.locator(`.sy-product[data-product="${first.slug}"] h1`).innerText(), first.name)
  await page.waitForURL((url) => url.pathname === "/products/" + second.slug)
  const result = await pending
  assert.equal(result.status(), 200)
  assert.equal(new URL(result.url()).origin, api)
  assert.equal(new URL(result.url()).searchParams.get("network"), "slow")
  assert.equal(await result.request().headerValue("cookie"), null)
  assert.match(await result.headerValue("server-timing"), /simulated;dur=1200/)
  assert.equal(await result.headerValue("cache-control"), "private, no-store")
  await page.locator(`.sy-product[data-product="${second.slug}"] h1`).waitFor()
  assert.equal(await thumbnail.getAttribute("aria-current"), "page")
  assert.equal(await page.locator('[data-carousel-product][aria-busy="true"]').count(), 0)
  assert.equal(documents.length, 1, "carousel navigation stays in the current document")
  assert.deepEqual(reads, [result.url()], "no detail read for hydration and one for the carousel")
  assert.deepEqual(errors, [])
  t.diagnostic(`SSR on ${shop}, carousel GET ${result.url()}`)
})

test("session mutations persist through the public storefront and its SSR renderer", async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const customer = await browser.newContext({ javaScriptEnabled: false, reducedMotion: "reduce" })
  customer.setDefaultTimeout(15000)
  const page = await customer.newPage()
  assert.equal((await page.goto(shop + "/products/mile-marker-tee")).status(), 200)
  await page.locator('.sy-product button[type="submit"]').click()
  assert.equal(new URL(page.url()).pathname, "/cart")
  const cart = async (context) => (await context.request.get(shop + "/api/cart")).json()
  assert.equal((await cart(customer)).quantity, 1)
  await page.reload()
  assert.ok((await page.locator(".sy-cart-page").innerText()).includes("Mile Marker Tee"))
  const other = await browser.newContext()
  assert.equal((await cart(other)).quantity, 0)
  await customer.request.post(shop + "/api/network", { data: { profile: "offline" } })
  assert.equal((await page.goto(shop + "/products/relay-radio")).status(), 503)
})
