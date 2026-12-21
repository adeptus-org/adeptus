import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { chromium, webkit } from "playwright"
import { PAYLOAD_ID } from "@adeptus/core/internal"
import { startSupply } from "./support/server.mjs"

let shop, browser
before(async () => {
  shop = await startSupply({ production: process.env.SUPPLY_PRODUCTION === "1" })
  browser = await (process.env.ENGINE === "webkit" ? webkit : chromium).launch()
})
after(async () => {
  await browser?.close()
  await shop?.close()
})

async function shopper(t, options = {}) {
  const context = await browser.newContext({ reducedMotion: "reduce", ...options })
  t.after(() => context.close())
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  page.setDefaultTimeout(7000)
  return page
}
const url = (path) => new URL(path, shop.origin).href
async function visit(page, path) {
  const response = await page.goto(url(path))
  await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
  return response
}
async function setProfile(page, profile) {
  const response = await page.request.post(url("/api/network"), { data: { profile } })
  assert.equal(response.status(), 200)
}
const add = (page) => page.getByRole("button", { name: /Add to bag/ }).click({ noWaitAfter: true })

// Native Navigation API actions cancel the document POST. In Chromium, locator
// actions can still wait for that navigation. Press once the control is stable.
async function pressInDrawer(page, selector) {
  const position = await page.waitForFunction(async (selector) => {
    const control = document.querySelector("#bag-drawer[data-open] " + selector)
    if (!control || control.disabled) return false
    const start = control.getBoundingClientRect()
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const rect = control.getBoundingClientRect()
    if (
      !control.isConnected ||
      start.x !== rect.x ||
      start.y !== rect.y ||
      start.width !== rect.width ||
      start.height !== rect.height
    )
      return false
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2
    return control.contains(document.elementFromPoint(x, y)) ? { x, y } : false
  }, selector)
  const { x, y } = await position.jsonValue()
  await page.mouse.click(x, y)
}

test("a renewed bag keeps the same hydration identity across documents and unrelated cookie changes", async (t) => {
  const page = await shopper(t, { javaScriptEnabled: false })
  const context = page.context()
  const setCookie = (name, value) => context.addCookies([{ name, value, url: shop.origin }])
  const identity = async () => JSON.parse(await page.locator(`script#${PAYLOAD_ID}`).textContent()).identity
  await setCookie("sy_bag", "invalid")
  await page.goto(url("/products/relay-radio"))
  const before = await identity()
  assert.ok(before)
  const session = (await context.cookies()).find(({ name }) => name === "sy_bag")
  assert.notEqual(session.value, "invalid")
  assert.notEqual(before, session.value)
  await setCookie("other_app", "private")
  await page.reload()
  assert.equal(await identity(), before)
})

test("direct URLs include their content in the HTML and hydration adopts the no-store product without reading it", async (t) => {
  const direct = await fetch(url("/products/mile-marker-tee?Size=Medium"))
  assert.equal(direct.status, 200)
  const html = await direct.text()
  assert.match(html, /<h1[^>]*>Mile Marker Tee<\/h1>/)
  assert.match(html, /name="variantId" value="m"/)
  for (const [path, status] of [
    ["/missing", 404],
    ["/products/unknown", 404],
    ["/collections/unknown", 404],
    ["/categories/apparel", 200],
    ["/faq", 200],
    ["/cart", 200],
  ]) {
    const response = await fetch(url(path))
    assert.equal(response.status, status, path)
    if (path === "/categories/apparel") {
      const html = await response.text()
      assert.match(html, /data-catalog-theme="apparel"/)
      assert.match(html, /class="sy-filters"/)
      assert.match(html, /href="\/products\/mile-marker-tee"/)
      assert.doesNotMatch(html, /href="\/products\/relay-radio"/)
      assert.doesNotMatch(html, /data-router-region=/, "a late server patch must not replace the catalog controls")
    } else await response.arrayBuffer()
  }
  const page = await shopper(t)
  // The title the HTML arrived with, and whether a loading screen was ever drawn.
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
  const reads = []
  page.on("request", (r) => {
    if (/\/api\/products\//.test(r.url())) reads.push(r.url())
  })
  await visit(page, "/products/relay-radio")
  assert.deepEqual(reads, [])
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
})

test("rows, zoom and browser history return the shopper to their catalog", async (t) => {
  const page = await shopper(t)
  await visit(page, "/")
  await page.getByRole("button", { name: "Zoom in" }).click()
  const magnification = await page.locator('[data-zoom="home"]').textContent()
  assert.notEqual(magnification, "100%")
  await page.getByRole("button", { name: "Rows", exact: true }).click()
  assert.equal(page.url(), url("/"))
  await page.locator('.sy-rows a[href="/products/relay-radio"]').click()
  await page.getByRole("heading", { name: "Relay Radio" }).waitFor()
  await page.goBack()
  await page.locator('.sy-catalog[data-mode="rows"]').waitFor()
  await page.getByRole("button", { name: "Surface", exact: true }).click()
  await page.locator('.sy-catalog[data-mode="surface"]').waitFor()
  // The first ResizeObserver delivery on the visible canvas must keep the
  // camera restored from rows. A synchronous check can miss that delivery.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await page.locator('[data-zoom="home"]').textContent(), magnification)
  await page.goForward()
  await page.getByRole("heading", { name: "Relay Radio" }).waitFor()
})

test("the catalog stays on screen while a cold product loads, and a later link wins", async (t) => {
  const page = await shopper(t)
  await visit(page, "/")
  await setProfile(page, "slow")
  const request = page.waitForRequest(url("/api/products/relay-radio"))
  await page.locator('.sy-sheet:not(.sy-mirror) a[href="/products/relay-radio"]').click({ noWaitAfter: true })
  await request
  assert.equal(page.url(), url("/"))
  assert.equal(await page.locator(".sy-product").count(), 0)
  assert.equal(await page.locator(".sy-catalog").isVisible(), true)
  await page.getByRole("link", { name: "Search", exact: true }).click()
  await page.getByRole("searchbox").waitFor()
  await page.waitForTimeout(1350)
  assert.equal(page.url(), url("/search"))
  assert.equal(await page.locator(".sy-product").count(), 0)
})

test("variant replacement, cart drawer, count and independently rendered cart agree", async (t) => {
  const page = await shopper(t)
  await visit(page, "/categories/apparel")
  await page.getByRole("button", { name: "Rows", exact: true }).click()
  await page.locator('.sy-rows a[href="/products/mile-marker-tee"]').click()
  await page.getByRole("link", { name: "Medium", exact: true }).click()
  await page.waitForURL(url("/products/mile-marker-tee?Size=Medium"))
  await add(page)
  await page.waitForFunction(() => document.querySelector("#bag-drawer[data-open]")?.textContent.includes("Medium"))
  assert.equal(page.url(), url("/products/mile-marker-tee?Size=Medium"))
  await pressInDrawer(page, 'button[aria-label="Increase quantity of Mile Marker Tee"]')
  await page.waitForFunction(() => document.querySelector("[data-bag-count]")?.textContent === "2")
  await page.keyboard.press("Escape")
  // The warm catalog can paint before the layout's no-store cart finishes.
  const [backCart] = await Promise.all([page.waitForResponse(url("/api/cart")), page.goBack()])
  await page.locator('.sy-catalog[data-catalog-theme="apparel"]').waitFor()
  assert.equal((await backCart.json()).quantity, 2)
  await page.waitForFunction(() => !window.navigation?.transition)
  assert.equal(page.url(), url("/categories/apparel"))
  await visit(page, "/cart")
  await page.waitForFunction(
    () => document.querySelector('main [aria-label="Quantity 2"]')?.getClientRects().length > 0,
  )
  await page.getByRole("button", { name: "Remove Mile Marker Tee" }).click({ noWaitAfter: true })
  await page.waitForFunction(() => document.querySelector("main")?.textContent.includes("Your bag is empty"))
})

test("collection and price URLs, search results and empty state match direct visits", async (t) => {
  const page = await shopper(t)
  await visit(page, "/collections/field-kit?filter.v.price.lte=30")
  await page.getByRole("heading", { name: /No matching objects/ }).waitFor()
  await page.getByRole("link", { name: "Search", exact: true }).click()
  await page.getByRole("searchbox").fill("radio")
  await page.waitForURL(url("/search?q=radio"))
  await page.locator('.search-group a[href="/products/relay-radio"]').waitFor()
  assert.equal(await page.locator(".search-group li").count(), 1)
  await page.getByRole("searchbox").fill("absent item")
  await page.getByText("No products match this search.", { exact: false }).waitFor()
})

test("network profiles recover a failed cold document and slow down actual HTTP transfers", async (t) => {
  const page = await shopper(t)
  await visit(page, "/")
  await setProfile(page, "offline")
  const failed = await visit(page, "/products/dispatch-cap")
  assert.equal(failed.status(), 503)
  await setProfile(page, "throttled")
  const start = performance.now()
  const response = await page.request.get(url("/api/catalog"))
  const bytes = (await response.body()).length
  assert.equal(response.status(), 200)
  assert.ok(performance.now() - start >= 270 + (bytes * 1000) / 4096 - 120)
  await setProfile(page, "fast")
  await page.getByRole("button", { name: "Try again" }).click()
  await page.getByRole("heading", { name: "Dispatch Cap" }).waitFor()
})

test("mobile bag opens over the catalog, closes on Escape and fits the viewport", async (t) => {
  const page = await shopper(t, { viewport: { width: 390, height: 844 }, hasTouch: true })
  await visit(page, "/")
  await page.locator(".bag-toggle").tap()
  await page.getByRole("dialog", { name: "Shopping bag" }).waitFor()
  assert.equal(page.url(), url("/"))
  await page.keyboard.press("Escape")
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test("warm collection projects its catalog before the HTTP confirmation completes", async (t) => {
  const page = await shopper(t)
  const reads = []
  page.on("request", (request) => {
    if (/\/api\/(catalog|cart)/.test(request.url())) reads.push(request.url())
  })
  await visit(page, "/")
  assert.deepEqual(reads, [], "hydrate the catalog and bag from the document")
  const endpoint = url("/api/catalog?collection=field-kit")
  const release = Promise.withResolvers()
  await page.route(endpoint, async (route) => {
    await release.promise
    const response = await route.fetch()
    // A changed inventory proves that the HTTP answer replaces the projection.
    await route.fulfill({ response, json: { ...(await response.json()), products: [] } })
  })
  const catalog = page.locator('.sy-catalog[data-catalog-theme="field-kit"]')
  try {
    await page.locator(".sy-filters-toggle").click()
    await Promise.all([
      page.waitForRequest(endpoint),
      page.locator('.sy-filter-menu a[href="/collections/field-kit"]').click({ noWaitAfter: true }),
    ])
    await page.waitForURL(url("/collections/field-kit"))
    const tiles = catalog.locator(".sy-sheet:not(.sy-mirror) [data-product]")
    await tiles.first().waitFor()
    assert.deepEqual(await tiles.evaluateAll((items) => items.map((item) => item.dataset.product)), [
      "relay-radio",
      "transit-tote",
      "mile-marker-tee",
      "survey-compass",
    ])
  } finally {
    release.resolve()
    await page.unrouteAll({ behavior: "wait" })
  }
  await catalog.getByRole("heading", { name: "No matching objects" }).waitFor()
})

test("sticker folder, information sheet and theme work from the shell", async (t) => {
  const page = await shopper(t)
  await visit(page, "/stickers")
  await page
    .getByRole("dialog", { name: "Stickers" })
    .getByRole("link", { name: /Summit Decal/i })
    .waitFor()
  await page.keyboard.press("Escape")
  await page.waitForURL(url("/"))
  await page.getByRole("button", { name: "Toggle dark theme" }).click()
  assert.equal(await page.locator(".shop-shell").getAttribute("data-theme"), "dark")
  await page.locator(".shop-menu-toggle").click()
  await page.getByRole("link", { name: "FAQs" }).click()
  await page.getByRole("heading", { name: "FAQs" }).waitFor()
  await page.keyboard.press("Escape")
  await page.waitForURL(url("/"))
})

test("gift selection survives a shareable URL, the bag and the simulated checkout", async (t) => {
  const page = await shopper(t)
  await visit(page, "/products/digital-gift-card")
  assert.equal(new URL(page.url()).searchParams.get("Value"), "$15")
  await page.getByRole("link", { name: "$50", exact: true }).click()
  await page.waitForURL(url("/products/digital-gift-card?Value=%2450"))
  await page.locator('input[name="recipientName"]').fill("Demo guest")
  await page.locator('input[name="recipientEmail"]').fill("guest@example.test")
  await add(page)
  await page.waitForFunction(() => document.querySelector("#bag-drawer[data-open]")?.innerText.includes("Demo guest"))
  await pressInDrawer(page, 'a[href="/checkout"]')
  await page.waitForURL(url("/checkout"))
  await page.getByRole("heading", { name: /Checkout/ }).waitFor()
  assert.match(await page.locator("main").innerText(), /\$50/)
})

test("product navigation animates the selected artwork and respects reduced motion", async (t) => {
  for (const prefersMotion of [true, false]) {
    const page = await shopper(t, { reducedMotion: prefersMotion ? "no-preference" : "reduce" })
    await visit(page, "/")
    const available = await page.evaluate(() => {
      if (typeof document.startViewTransition !== "function") return false
      const start = document.startViewTransition.bind(document)
      document.startViewTransition = (options) => {
        document.documentElement.dataset.observedMotion = options.types.join(" ")
        return start(options)
      }
      return true
    })
    await page.locator('.sy-sheet:not(.sy-mirror) a[href="/products/relay-radio"]').click()
    await page.getByRole("heading", { name: "Relay Radio" }).waitFor()
    const motion = await page.locator("html").getAttribute("data-observed-motion")
    if (available && prefersMotion) {
      assert.match(motion, /fade-out/)
      assert.equal(
        await page.locator(".sy-plate img").evaluate((image) => getComputedStyle(image).viewTransitionName),
        "product-art",
      )
    } else assert.equal(motion, null)
  }
})

test("the native product form writes once and redirects to that shopper's cart", async (t) => {
  const page = await shopper(t, { javaScriptEnabled: false })
  await page.goto(url("/products/relay-radio"))
  const posts = []
  page.on("response", (response) => {
    if (response.request().method() === "POST") posts.push([new URL(response.url()).pathname, response.status()])
  })
  await page.getByRole("button", { name: /Add to bag/ }).click()
  await page.waitForURL(url("/cart"))
  assert.deepEqual(posts, [["/products/relay-radio", 303]])
  assert.equal((await (await page.request.get(url("/api/cart"))).json()).quantity, 1)
  const second = await shopper(t, { javaScriptEnabled: false })
  assert.equal((await (await second.request.get(url("/api/cart"))).json()).quantity, 0)
})

test("the catalog's layout and the theme draw their own buttons again, and nothing else of the screen", async (t) => {
  const page = await shopper(t)
  await visit(page, "/")
  const pressed = (mode) =>
    page.locator(`.sy-catalog:not([inert] *) [data-mode-button="${mode}"]`).first().getAttribute("aria-pressed")
  assert.deepEqual([await pressed("surface"), await pressed("rows")], ["true", "false"])
  // Each node marked now is the one looked at later: none of them is made anew.
  await page.evaluate(() => {
    for (const selector of [".shop-shell", ".sy-catalog", ".sy-modes", ".sy-floor", '[data-mode-button="rows"]']) {
      document.querySelector(selector).dataset.kept = selector
    }
  })
  await page.getByRole("button", { name: "Rows", exact: true }).click()
  await page.locator('.sy-catalog[data-mode="rows"]').waitFor()
  await page.locator('[data-mode-button="rows"][aria-pressed="true"]').first().waitFor()
  assert.equal(await pressed("surface"), "false")
  assert.deepEqual(
    await page.evaluate(() => Array.from(document.querySelectorAll("[data-kept]"), (node) => node.dataset.kept).sort()),
    [".shop-shell", ".sy-catalog", ".sy-floor", ".sy-modes", '[data-mode-button="rows"]'],
  )
  // Another catalog, drawn later in the same level: it starts from the same choice.
  await page.locator(".sy-filters-toggle").click()
  await page.locator('.sy-filter-menu a[href^="/collections/"]').first().click()
  await page.waitForURL(/\/collections\//)
  await page.locator('.sy-catalog[data-mode="rows"] [data-mode-button="rows"][aria-pressed="true"]').first().waitFor()
  // The theme's button follows the theme, and the document does too.
  const theme = page.getByRole("button", { name: "Toggle dark theme" })
  assert.equal(await theme.getAttribute("aria-pressed"), "false")
  await theme.evaluate((node) => {
    node.dataset.kept = "theme"
  })
  await theme.click()
  await page.locator('.theme-button[aria-pressed="true"]').waitFor()
  assert.equal(await page.locator(".shop-shell").getAttribute("data-theme"), "dark")
  assert.equal(await theme.getAttribute("data-kept"), "theme")
  // A new document: the server draws the surface and the light theme, and the shopper's
  // own choices are back once the page is taken over.
  await page.reload()
  await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
  await page.locator('.sy-catalog[data-mode="rows"] [data-mode-button="rows"][aria-pressed="true"]').first().waitFor()
  await page.locator('.theme-button[aria-pressed="true"]').waitFor()
})
