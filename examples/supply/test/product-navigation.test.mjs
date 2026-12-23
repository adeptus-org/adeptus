import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { chromium, webkit } from "playwright"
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

const scene = ".sy-product-backdrop"
const rail = "[data-product-carousel]"
const url = (path) => new URL(path, shop.origin).href
const thumbnail = (page, slug) => page.locator(`${rail} [data-carousel-product="${slug}"]`)
const panel = (page, slug) => page.locator(`.sy-product[data-product="${slug}"]`)

async function shopper(t, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options })
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors, [])
  })
  page.setDefaultTimeout(8000)
  return page
}

async function visit(page, path) {
  const response = await page.goto(url(path))
  assert.equal(response.status(), 200)
  await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
}

async function setProfile(page, profile) {
  assert.equal((await page.request.post(url("/api/network"), { data: { profile } })).status(), 200)
}

async function focused(page, slug) {
  // Tiled copies wrap at the edges of the surface. Whichever copy arrived must be at the anchor.
  await page.waitForFunction(
    ({ scene, slug }) => {
      const surface = document.querySelector(scene)
      if (surface?.dataset.cameraProduct !== slug || surface.hasAttribute("data-camera-moving")) return false
      const focus = surface.querySelector(".sy-camera-focus")?.getBoundingClientRect()
      if (!focus) return false
      return [...surface.querySelectorAll(`[data-product="${slug}"] .sy-photo`)].some((photo) => {
        const rect = photo.getBoundingClientRect()
        return rect.width > 0 && Math.hypot(rect.x + rect.width / 2 - focus.x, rect.y + rect.height / 2 - focus.y) < 3
      })
    },
    { scene, slug },
  )
}

async function selected(page, slug) {
  await page.locator(`${rail} [data-carousel-product="${slug}"][aria-current="page"]`).waitFor()
  assert.equal(await page.locator(`${rail} [aria-current="page"]`).count(), 1)
}

// While WebKit is deferring a Navigation API commit, locator auto-wait waits for the
// navigation to finish. Sample the live document to observe the intermediate state.
async function pendingThumbnail(page, slug) {
  const snapshot = await page.waitForFunction((slug) => {
    const nodes = document.querySelectorAll("[data-carousel-product][aria-busy=true]")
    if (nodes.length !== 1 || nodes[0].dataset.carouselProduct !== slug) return false
    return {
      path: location.pathname,
      selected: document.querySelector("[data-carousel-product][aria-current=page]")?.dataset.carouselProduct,
      panel: document.querySelector(".sy-product")?.dataset.product,
      camera: document.querySelector(".sy-product-backdrop")?.dataset.cameraProduct,
      animation: getComputedStyle(nodes[0].querySelector("img")).animationName,
    }
  }, slug)
  return snapshot.jsonValue()
}

async function catalogProducts(page) {
  const response = await page.request.get(url("/api/catalog"))
  assert.equal(response.status(), 200)
  const { products } = await response.json()
  assert.equal(products.length, 14)
  return products
}

async function fullCarousel(page, products) {
  const links = page.locator(`${rail} a[data-carousel-product]:visible`)
  const paths = await links.evaluateAll((anchors) => anchors.map((anchor) => anchor.pathname))
  assert.deepEqual(
    paths,
    products.map((product) => `/products/${product.slug}`),
  )
}

async function carouselFitsSheet(page) {
  const sheet = await page.locator(".sy-product-outlet").boundingBox()
  const carousel = await page.locator(rail).boundingBox()
  assert.ok(sheet && carousel)
  assert.deepEqual(
    [carousel.x, carousel.x + carousel.width],
    [sheet.x, sheet.x + sheet.width],
    "the carousel and product sheet share their left and right edges",
  )
  assert.ok(carousel.y >= sheet.y + sheet.height - 1, "the carousel sits below the sheet")
}

// Installed before the document: the product title the HTML arrived with, and whether
// a loading screen was ever drawn, so adoption is told apart from an equal re-render.
async function watchHydration(page) {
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
}
async function adopted(page) {
  return page.evaluate(() => {
    const seen = window.__supplyHydration
    return {
      sameTitle: seen.title !== null && seen.title === document.querySelector(".sy-product h1"),
      loading: seen.loading,
    }
  })
}

async function productData(page, slug, name) {
  await panel(page, slug).getByRole("heading", { name, exact: true }).waitFor()
  assert.equal(await panel(page, slug).locator(".sy-plate img").getAttribute("src"), `/art/${slug}.webp`)
}

async function observeDataMotion(page) {
  await page.evaluate(() => {
    window.productArrivals = []
    document.addEventListener("animationstart", (event) => {
      const product = event.target.closest(".sy-product")
      if (product && event.animationName === "sy-product-arrive") window.productArrivals.push(product.dataset.product)
    })
  })
}

test("the carousel pulses the destination before moving the same world and replacing its history entry", async (t) => {
  const page = await shopper(t, { reducedMotion: "no-preference" })
  await visit(page, "/")
  await page.locator('.sy-sheet:not(.sy-mirror) a[href="/products/relay-radio"]').click()
  await productData(page, "relay-radio", "Relay Radio")
  await focused(page, "relay-radio")
  const world = await page.locator(`${scene} .sy-world`).elementHandle()
  await panel(page, "relay-radio").getByRole("button", { name: "Next view" }).click()
  assert.equal(
    await panel(page, "relay-radio").locator(".sy-plate img").getAttribute("src"),
    "/art/relay-radio-detail.webp",
  )
  assert.equal(
    await page.locator(`${scene} [data-product="relay-radio"] .sy-photo img`).first().getAttribute("src"),
    "/art/relay-radio-detail.webp",
  )
  const startTransform = await world.evaluate((node) => getComputedStyle(node).transform)
  const historyLength = await page.evaluate(() => history.length)
  await setProfile(page, "slow")
  await observeDataMotion(page)

  let received = false
  const response = page.waitForResponse((r) => r.url() === url("/api/products/mile-marker-tee"))
  response.then(() => {
    received = true
  })
  await thumbnail(page, "mile-marker-tee").click({ noWaitAfter: true })
  const pending = await pendingThumbnail(page, "mile-marker-tee")
  assert.equal(received, false)
  assert.deepEqual(pending, {
    path: "/products/relay-radio",
    selected: "relay-radio",
    panel: "relay-radio",
    camera: "relay-radio",
    animation: "sy-carousel-pulse",
  })
  assert.equal(await world.evaluate((node) => getComputedStyle(node).transform), startTransform)
  assert.equal((await response).status(), 200)
  await page.waitForURL(url("/products/mile-marker-tee"))
  await selected(page, "mile-marker-tee")
  assert.equal(await page.locator(`${rail} [aria-busy="true"]`).count(), 0)
  await productData(page, "mile-marker-tee", "Mile Marker Tee")
  await focused(page, "mile-marker-tee")
  assert.equal(
    await world.evaluate((node, selector) => node === document.querySelector(selector), `${scene} .sy-world`),
    true,
  )
  await page.waitForFunction(() => window.productArrivals.includes("mile-marker-tee"))

  await page.getByRole("link", { name: "Medium", exact: true }).click()
  await page.waitForURL(url("/products/mile-marker-tee?Size=Medium"))
  assert.equal(await panel(page, "mile-marker-tee").locator('[name="variantId"]').inputValue(), "m")
  assert.equal(await page.evaluate(() => history.length), historyLength)
  await page.goBack()
  await page.waitForURL(url("/"))
  await page.locator('.sy-catalog[data-mode="surface"]').waitFor()
  await page.goForward()
  await page.waitForURL(url("/products/mile-marker-tee?Size=Medium"))
  await productData(page, "mile-marker-tee", "Mile Marker Tee")
  await selected(page, "mile-marker-tee")
  await focused(page, "mile-marker-tee")
})

test("closing the last product returns to its catalog entry and Forward reopens the selection", async (t) => {
  const page = await shopper(t, { reducedMotion: "reduce" })
  const origin = "/collections/field-kit?filter.v.price.lte=80"
  await visit(page, origin)
  await page.getByRole("button", { name: "Rows", exact: true }).click()
  await page.locator('.sy-rows a[href="/products/relay-radio"]').click()
  await productData(page, "relay-radio", "Relay Radio")
  await thumbnail(page, "transit-tote").click()
  await productData(page, "transit-tote", "Transit Tote")
  const historyLength = await page.evaluate(() => history.length)
  for (const close of [
    () => page.keyboard.press("Escape"),
    () => page.getByRole("link", { name: "Close Transit Tote" }).click(),
    () => page.locator(".sy-product-dismiss").click({ position: { x: 12, y: 110 } }),
  ]) {
    await close()
    await page.waitForURL(url(origin))
    await page.locator('.sy-catalog[data-mode="rows"]').waitFor()
    assert.equal(await page.evaluate(() => history.length), historyLength)
    await page.goForward()
    await productData(page, "transit-tote", "Transit Tote")
    await selected(page, "transit-tote")
  }
})

test("closing a direct product visit ignores a catalog from an earlier document", async (t) => {
  const page = await shopper(t, { reducedMotion: "reduce" })
  await visit(page, "/collections/field-kit")
  await visit(page, "/products/relay-radio")
  const close = page.getByRole("link", { name: "Close Relay Radio" })
  assert.equal(await close.evaluate((link) => link.href), url("/"))
  const index = await page.evaluate(() => navigation.currentEntry.index)
  await close.click()
  await page.waitForURL(url("/"))
  assert.equal(await page.evaluate(() => navigation.currentEntry.index), index)
})

test("another carousel selection supersedes an in-flight detail request", async (t) => {
  const page = await shopper(t)
  await visit(page, "/products/relay-radio")
  await setProfile(page, "slow")
  // Release B *after* C has rendered, including on machines with a very fast loopback.
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const toteRequest = page.waitForRequest(url("/api/products/transit-tote"))
  let delivered
  const handled = new Promise((resolve) => {
    delivered = resolve
  })
  await page.route(url("/api/products/transit-tote"), async (route) => {
    try {
      const response = await route.fetch()
      await gate
      await route.fulfill({ response })
    } finally {
      delivered()
    }
  })
  try {
    await thumbnail(page, "transit-tote").click({ noWaitAfter: true })
    await toteRequest
    await pendingThumbnail(page, "transit-tote")
    await page.evaluate(() => document.querySelector('[data-carousel-product="survey-compass"]').click())
    const pending = await pendingThumbnail(page, "survey-compass")
    assert.equal(pending.selected, "relay-radio")
    assert.equal(pending.path, "/products/relay-radio")
    await page.waitForURL((u) => u.pathname === "/products/survey-compass")
    await productData(page, "survey-compass", "Survey Compass")
  } finally {
    release()
  }
  await handled
  await focused(page, "survey-compass")
  await selected(page, "survey-compass")
  assert.equal(await panel(page, "transit-tote").count(), 0)
  assert.equal(new URL(page.url()).pathname, "/products/survey-compass")
})

test("two quick Next clicks move the pending thumbnail while the committed selection stays put", async (t) => {
  const page = await shopper(t, { reducedMotion: "reduce" })
  await visit(page, "/products/relay-radio")
  const [first, second, third] = await catalogProducts(page)
  assert.equal(first.slug, "relay-radio")
  await setProfile(page, "slow")
  const next = page.locator(`${rail} [data-next-product-link]`)
  const rect = await next.boundingBox()
  assert.ok(rect)
  const advance = () => page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2)
  await advance()
  await pendingThumbnail(page, second.slug)
  await advance()
  const pending = await pendingThumbnail(page, third.slug)
  assert.equal(pending.animation, "none")
  assert.equal(pending.selected, first.slug)
  assert.equal(pending.path, "/products/" + first.slug)
  await productData(page, third.slug, third.name)
  await selected(page, third.slug)
  assert.equal(page.url(), url("/products/" + third.slug))
  assert.equal(await page.locator(`${rail} [aria-busy="true"]`).count(), 0)
})

test("a failed product request keeps other product routes reachable", async (t) => {
  const page = await shopper(t)
  await visit(page, "/products/relay-radio")
  await setProfile(page, "offline")
  const failure = page.waitForResponse(url("/api/products/transit-tote"))
  await thumbnail(page, "transit-tote").click({ noWaitAfter: true })
  assert.equal((await failure).status(), 503)
  await page.waitForFunction(() => {
    const feedback = document.querySelector("#navigation-feedback")
    return !feedback.hidden && /couldn.t load/i.test(feedback.textContent)
  })
  assert.equal(page.url(), url("/products/relay-radio"))
  const origin = await page.evaluate(() => ({
    selected: document.querySelector("[data-carousel-product][aria-current=page]")?.dataset.carouselProduct,
    panel: document.querySelector(".sy-product")?.dataset.product,
    busy: document.querySelectorAll("[data-carousel-product][aria-busy=true]").length,
  }))
  assert.deepEqual(origin, { selected: "relay-radio", panel: "relay-radio", busy: 0 })
  await setProfile(page, "fast")
  await page.evaluate(() => document.querySelector('[data-carousel-product="mile-marker-tee"]').click())
  await productData(page, "mile-marker-tee", "Mile Marker Tee")
  await selected(page, "mile-marker-tee")
  await focused(page, "mile-marker-tee")
})

test("a product deep link ships its variants, carousel links and background without JavaScript", async (t) => {
  const page = await shopper(t, { javaScriptEnabled: false })
  const response = await page.goto(url("/products/mile-marker-tee?Size=Medium"))
  assert.equal(response.status(), 200)
  await productData(page, "mile-marker-tee", "Mile Marker Tee")
  assert.equal(await panel(page, "mile-marker-tee").locator('[name="variantId"]').inputValue(), "m")
  assert.equal((await page.locator(`${scene} .sy-world [data-product="mile-marker-tee"]`).count()) > 0, true)
  await selected(page, "mile-marker-tee")
  const products = await catalogProducts(page)
  await fullCarousel(page, products)
  await thumbnail(page, "digital-gift-card").click()
  await productData(page, "digital-gift-card", "Digital Gift Card")
  await selected(page, "digital-gift-card")
  await fullCarousel(page, products)
})

test("every product shows the catalog in API order after entering from a filtered collection", async (t) => {
  const page = await shopper(t, { reducedMotion: "reduce" })
  const products = await catalogProducts(page)
  await visit(page, "/collections/field-kit?filter.v.price.gte=60")
  await page.getByRole("button", { name: "Rows", exact: true }).click()
  assert.equal(await page.locator('.sy-rows a[href="/products/station-mug"]').count(), 0)
  await page.locator('.sy-rows a[href="/products/relay-radio"]').click()
  await productData(page, "relay-radio", "Relay Radio")
  await fullCarousel(page, products)
  await carouselFitsSheet(page)

  // A catalog link can cross collection boundaries. Every destination must still
  // expose the same routes, including products outside the originating filter.
  for (const { slug, name } of products) {
    if (new URL(page.url()).pathname !== `/products/${slug}`) await thumbnail(page, slug).click()
    await productData(page, slug, name)
    await selected(page, slug)
    await fullCarousel(page, products)
  }

  const first = products[0],
    last = products.at(-1)
  await page.locator(`${rail} [data-next-product-link]`).click()
  await productData(page, first.slug, first.name)
  await selected(page, first.slug)
  await page.locator(`${rail} [data-previous-product-link]`).click()
  await productData(page, last.slug, last.name)
  await selected(page, last.slug)
})

test("hydration reads no product; each carousel visit reads it again since its HTTP response forbids storage", async (t) => {
  const page = await shopper(t, { reducedMotion: "reduce" })
  await watchHydration(page)
  const responses = []
  page.on("response", (response) => {
    if (new URL(response.url()).pathname.startsWith("/api/products/")) responses.push(response)
  })
  async function expectOneRead(slug) {
    assert.deepEqual(
      responses.map((response) => response.url()),
      [url("/api/products/" + slug)],
    )
    const response = responses.pop()
    assert.equal(response.request().method(), "GET")
    assert.equal(response.status(), 200)
    assert.equal(await response.headerValue("cache-control"), "private, no-store")
  }
  await visit(page, "/products/relay-radio")
  await productData(page, "relay-radio", "Relay Radio")
  // The server's render answered the first screen: the browser adopted it as it was.
  assert.deepEqual(
    responses.map((response) => response.url()),
    [],
  )
  assert.deepEqual(await adopted(page), { sameTitle: true, loading: false })
  for (const [slug, name] of [
    ["dispatch-cap", "Dispatch Cap"],
    ["relay-radio", "Relay Radio"],
    ["dispatch-cap", "Dispatch Cap"],
  ]) {
    await thumbnail(page, slug).click()
    await productData(page, slug, name)
    await expectOneRead(slug)
  }
})

test("Back to the first product in the same document reads it again", async (t) => {
  const page = await shopper(t, { reducedMotion: "reduce" })
  const reads = []
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/products/")) reads.push(request.url())
  })
  await visit(page, "/products/relay-radio")
  await productData(page, "relay-radio", "Relay Radio")
  // The carousel replaces its entry: a plain link pushes one, which Back returns from.
  await page.evaluate(() => {
    const link = Object.assign(document.createElement("a"), {
      href: "/products/dispatch-cap",
      textContent: "Dispatch Cap link",
    })
    link.id = "pushed-link"
    document.body.append(link)
  })
  await page.locator("#pushed-link").click()
  await productData(page, "dispatch-cap", "Dispatch Cap")
  await page.goBack()
  await productData(page, "relay-radio", "Relay Radio")
  assert.deepEqual(reads, [url("/api/products/dispatch-cap"), url("/api/products/relay-radio")])
})

test("revalidating the catalog beneath a product keeps both arrows and thumbnails working", async (t) => {
  const page = await shopper(t, { reducedMotion: "reduce" })
  const failures = []
  page.on("console", (message) => {
    if (message.text().includes("Background screen update failed")) failures.push(message.text())
  })
  const initialReads = []
  const recordRead = (request) => {
    if (/^\/api\/(catalog|cart|products)\b/.test(new URL(request.url()).pathname)) initialReads.push(request.url())
  }
  page.on("request", recordRead)
  await visit(page, "/products/survey-compass")
  await productData(page, "survey-compass", "Survey Compass")
  page.off("request", recordRead)
  assert.deepEqual(initialReads, [])

  // Only advance the wall clock used by the 30-second catalog cache. HTTP and
  // frame scheduling stay real, so the router must handle its background read.
  await page.clock.setFixedTime(new Date(Date.now() + 45_000))
  const refresh = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/catalog")
  await page.locator(`${rail} [data-next-product-link]`).click()
  await productData(page, "signal-lamp", "Signal Lamp")
  assert.equal((await refresh).status(), 200)
  await page.locator(`${rail} [data-previous-product-link]`).click()
  await productData(page, "survey-compass", "Survey Compass")
  assert.deepEqual(failures, [])
  await thumbnail(page, "mile-marker-tee").click()
  await productData(page, "mile-marker-tee", "Mile Marker Tee")
  await selected(page, "mile-marker-tee")
  assert.equal(new URL(page.url()).pathname, "/products/mile-marker-tee")
  assert.deepEqual(failures, [])
})

test("on touch with reduced motion the rail stays visible and the camera snaps to the tapped item", async (t) => {
  const page = await shopper(t, { viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" })
  await visit(page, "/products/relay-radio")
  await focused(page, "relay-radio")
  await observeDataMotion(page)
  await page.evaluate((selector) => {
    const surface = document.querySelector(selector)
    window.cameraAnimated = false
    new MutationObserver((changes) => {
      if (changes.some((change) => change.attributeName === "data-camera-moving")) window.cameraAnimated = true
    }).observe(surface, { attributes: true })
  }, scene)
  const visibleRail = await page.locator(rail).boundingBox()
  assert.ok(
    visibleRail && visibleRail.y >= 0 && visibleRail.y + visibleRail.height <= 845,
    "product links fit the initial viewport",
  )
  await carouselFitsSheet(page)
  const products = await catalogProducts(page)
  await fullCarousel(page, products)
  await thumbnail(page, "transit-tote").tap()
  await productData(page, "transit-tote", "Transit Tote")
  await selected(page, "transit-tote")
  await focused(page, "transit-tote")
  const state = await page.evaluate(() => ({
    scroll: scrollY,
    overflow: document.documentElement.scrollWidth > innerWidth,
    cameraAnimated: window.cameraAnimated,
    arrivals: window.productArrivals,
  }))
  assert.deepEqual(state, { scroll: 0, overflow: false, cameraAnimated: false, arrivals: [] })

  const track = page.locator(`${rail} .sy-carousel-track`)
  await track.evaluate((node) => node.scrollTo({ left: node.scrollWidth, behavior: "instant" }))
  const last = products.at(-1)
  const lastItem = thumbnail(page, last.slug)
  const itemBox = await lastItem.boundingBox()
  const trackBox = await track.boundingBox()
  assert.ok(
    itemBox && trackBox && itemBox.x >= trackBox.x && itemBox.x + itemBox.width <= trackBox.x + trackBox.width + 1,
    "horizontal scrolling exposes the entire last thumbnail",
  )
  await lastItem.tap()
  await productData(page, last.slug, last.name)
  await selected(page, last.slug)
})

test("the product sheet keeps its reading position through a variant, starts over for another product, and Back puts it back", async (t) => {
  const page = await shopper(t, { reducedMotion: "reduce", viewport: { width: 900, height: 420 } })
  await visit(page, "/products/mile-marker-tee")
  await productData(page, "mile-marker-tee", "Mile Marker Tee")
  // Let the initial canonical replace finish before measuring a user navigation.
  const size = (name) => url(`/products/mile-marker-tee?Size=${name}`)
  await page.waitForURL(size("Small"))
  await page.evaluate(() => document.fonts.ready)
  const sheet = page.locator(".sy-product-outlet")
  const scrolled = () => sheet.evaluate((node) => Math.round(node.scrollTop))
  // Tall enough to scroll in this window: the sheet scrolls by itself, not the page.
  assert.ok((await sheet.evaluate((node) => node.scrollHeight - node.clientHeight)) > 120)
  await sheet.evaluate((node) => {
    node.scrollTop = 120
  })
  // Another size of the same object: the same screen, where the reader was.
  const choose = async (name, activate) => {
    const option = panel(page, "mile-marker-tee").getByRole("link", { name, exact: true })
    await activate(option)
    await page.waitForURL(size(name))
    await page.waitForFunction(() => !window.navigation?.transition)
    assert.equal(await option.getAttribute("aria-current"), "true")
    assert.equal(await scrolled(), 120)
  }
  await choose("Medium", (option) => option.click())
  await choose("Large", (option) => option.press("Enter"))
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Large")
  await choose("Medium", (option) => option.evaluate((link) => link.click()))
  // Another object: its sheet starts at its top.
  await page.evaluate(() => {
    const link = Object.assign(document.createElement("a"), {
      href: "/products/dispatch-cap",
      textContent: "Dispatch Cap link",
    })
    link.id = "pushed-link"
    document.body.append(link)
  })
  await page.locator("#pushed-link").click({ force: true })
  await productData(page, "dispatch-cap", "Dispatch Cap")
  assert.equal(await scrolled(), 0)
  // Back to the first: where its entry was left.
  await page.goBack()
  await page.waitForURL(size("Medium"))
  await productData(page, "mile-marker-tee", "Mile Marker Tee")
  await page.waitForFunction(() => Math.round(document.querySelector(".sy-product-outlet").scrollTop) === 120)
})

test("the gallery's image is the one the floor behind the sheet shows, said through the scene", async (t) => {
  const page = await shopper(t, { reducedMotion: "reduce" })
  await visit(page, "/products/relay-radio")
  await productData(page, "relay-radio", "Relay Radio")
  await page.locator(`${scene}[data-camera-product="relay-radio"]`).waitFor({ state: "attached" })
  const tile = page.locator(`${scene} [data-product="relay-radio"] .sy-photo img`).first()
  const overview = await tile.getAttribute("src")
  assert.equal(await tile.getAttribute("data-detail"), null)
  // The sheet (a page) picks its close view: the floor (its layout) shows it too.
  await panel(page, "relay-radio").locator('[data-view="detail"]').click()
  await page
    .locator(`${scene} [data-product="relay-radio"] .sy-photo img[data-detail]`)
    .first()
    .waitFor({ state: "attached" })
  const shown = await panel(page, "relay-radio").locator(".sy-plate img").getAttribute("src")
  assert.equal(new URL(await tile.getAttribute("src"), page.url()).href, new URL(shown, page.url()).href)
  // And back to the first view.
  await panel(page, "relay-radio").locator("[data-view]").first().click()
  await page.waitForFunction(
    (selector) => !document.querySelector(selector)?.hasAttribute("data-detail"),
    `${scene} [data-product="relay-radio"] .sy-photo img`,
  )
  assert.notEqual(overview, null)
})

test("a guard's redirect is one navigation of the browser's: the one held goes on to its target", async (t) => {
  const page = await shopper(t, { reducedMotion: "reduce" })
  await visit(page, "/")
  // Every navigation the browser makes from here on, and every one it gives up.
  const native = await page.evaluate(() => {
    window.seen = { navigations: [], errors: 0 }
    navigation.addEventListener("navigate", (event) => {
      window.seen.navigations.push(
        event.navigationType + " " + new URL(event.destination.url).pathname + new URL(event.destination.url).search,
      )
    })
    navigation.addEventListener("navigateerror", () => {
      window.seen.errors++
    })
    const link = Object.assign(document.createElement("a"), {
      href: "/products/digital-gift-card",
      textContent: "Gift card link",
    })
    link.id = "pushed-link"
    document.body.append(link)
    return "NavigationPrecommitController" in window
  })
  const entries = await page.evaluate(() => navigation.entries().length)
  await page.locator("#pushed-link").click({ force: true })
  // The gift card's guard leads to its first value: the address the reader ends at.
  await page.waitForURL(url("/products/digital-gift-card?Value=%2415"))
  await productData(page, "digital-gift-card", "Digital Gift Card")
  const seen = await page.evaluate(() => window.seen)
  if (native) {
    // The browser's own deferred commit: the press is the only navigation, taken on
    // to the target while it is held. None is cancelled, and none is made anew.
    assert.deepEqual(seen.navigations, ["push /products/digital-gift-card"])
    assert.equal(seen.errors, 0)
  } else {
    // Emulated: the press is cancelled, as every held navigation is, and the target is
    // then committed. Two, and never a third in between.
    assert.deepEqual(seen.navigations, [
      "push /products/digital-gift-card",
      "push /products/digital-gift-card?Value=%2415",
    ])
  }
  // One entry more, of the target: Back returns to the catalog.
  assert.equal(await page.evaluate(() => navigation.entries().length), entries + 1)
  await page.goBack()
  await page.waitForURL(url("/"))
})
