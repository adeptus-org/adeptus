import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { chromium } from "playwright"
import { effectSite, fixture, nextSite, remixSite } from "./servers.mjs"

// Read the browser's request log and the upstream log independently. A GET in
// the upstream log alone cannot tell us which process issued it.
const catalog = "/public-demo/"
const detail = catalog + "item/BTC-USD"
const price = '[data-testid="detail"] dd'
const readyTrades = '[data-testid="trades"][data-state="Ready"] [data-trade-id]'
const failed = '[data-testid="link-feedback"][data-state="Failed"], [data-testid="route-error"]'

function trace(page, site, provider) {
  const browserRequests = []
  const offset = provider.log.length
  page.on("request", (request) => {
    const url = new URL(request.url())
    const type = request.resourceType()
    const destination = url.origin === provider.origin ? "provider" : url.origin === site ? "app" : "other"
    if (destination !== "provider" && !["document", "fetch", "xhr"].includes(type)) return
    browserRequests.push({ destination, type, method: request.method(), path: url.pathname })
  })
  return () => ({
    browserRequests,
    upstreamReads: provider.log.slice(offset).map(({ method, path }) => ({ method, path })),
  })
}

async function direct(browser, site, provider) {
  const page = await browser.newPage({ javaScriptEnabled: false })
  try {
    const finish = trace(page, site, provider)
    const response = await page.goto(site + detail)
    const visiblePrice = await page.locator(price).first().innerText()
    const evidence = finish()
    assert.equal(response.status(), 200)
    assert.equal(visiblePrice, "101.23")
    assert.equal(evidence.browserRequests.filter((req) => req.destination === "provider").length, 0)
    return { http: response.status(), visiblePrice, ...evidence }
  } finally {
    await page.close()
  }
}

async function click(browser, site, provider) {
  const page = await browser.newPage()
  try {
    await page.goto(site + catalog)
    await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
    const finish = trace(page, site, provider)
    await page
      .locator(`a[href="${detail}"]`)
      .first()
      .evaluate((anchor) => {
        window.qaTransportDocument = true
        anchor.click()
      })
    await page.locator([readyTrades, failed].join(", ")).first().waitFor()
    const detailVisible = await page.locator(price).first().isVisible()
    return {
      sameDocument: await page.evaluate(() => window.qaTransportDocument === true),
      finalPath: new URL(page.url()).pathname,
      outcome: detailVisible ? "detail" : "error",
      visiblePrice: detailVisible ? await page.locator(price).first().innerText() : null,
      ...finish(),
    }
  } finally {
    await page.close()
  }
}

async function failedClick(browser, site, provider) {
  const page = await browser.newPage()
  try {
    await page.goto(site + catalog)
    await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
    const finish = trace(page, site, provider)
    const pageErrors = []
    page.on("pageerror", (error) => pageErrors.push(error.message))
    provider.faults.set("stats", 503)
    const settled = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return (
        (url.origin === site && (url.pathname === detail || url.pathname === catalog + "_data/detail")) ||
        (url.origin === provider.origin && url.pathname === "/products/BTC-USD/stats")
      )
    })
    await page
      .locator(`a[href="${detail}"]`)
      .first()
      .evaluate((a) => {
        window.qaFaultDocument = true
        a.click()
      })
    const response = await settled
    // Some routers cancel the destination without displaying a failure. Observe
    // that state for a bounded interval as well as any rendered error screen.
    await delay(1800)
    const screen = await page.evaluate(() => ({
      sameDocument: window.qaFaultDocument === true,
      path: location.pathname,
      heading: document.querySelector("h1")?.textContent ?? null,
      alert:
        [...document.querySelectorAll('[role="alert"], [data-testid="link-feedback"][data-state="Failed"]')]
          .find((node) => node.getClientRects().length)
          ?.textContent?.trim() ?? null,
    }))
    const evidence = finish()
    assert.ok(evidence.upstreamReads.some((r) => r.path === "/products/BTC-USD/stats"))
    return {
      responseHttp: response.status(),
      responsePath: new URL(response.url()).pathname,
      afterResponseMs: 1800,
      ...screen,
      pageErrors,
      ...evidence,
    }
  } finally {
    provider.faults.clear()
    await page.close()
  }
}

async function retryTrades(browser, site, provider) {
  const page = await browser.newPage()
  provider.faults.set("trades", 503)
  try {
    await page.goto(site + detail)
    const retry = page.getByRole("button", { name: "Retry trades", exact: true })
    await retry.waitFor()
    await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
    provider.faults.clear()
    const finish = trace(page, site, provider)
    await retry.click({ noWaitAfter: true })
    // Effect claims the originating form navigation. Chromium's pending loader
    // can outlive it, so poll the actual visible table in the current document.
    await page.waitForFunction((selector) => !!document.querySelector(selector)?.getClientRects().length, readyTrades)
    assert.equal(new URL(page.url()).pathname, detail)
    return { recovered: true, ...finish() }
  } finally {
    provider.faults.clear()
    await page.close()
  }
}

const provider = await fixture()
let browser
try {
  browser = await chromium.launch()
  const report = { date: new Date().toISOString(), browser: browser.version(), cases: {} }
  for (const [id, createSite] of [
    ["effect", effectSite],
    ["next", nextSite],
    ["remix", remixSite],
  ]) {
    console.log("Tracing", id)
    const site = await createSite(provider.origin)
    try {
      provider.cors(false)
      console.log(id, "direct SSR without CORS")
      const directSsr = await direct(browser, site.origin, provider)
      console.log(id, "client navigation without CORS")
      const softNavigation = await click(browser, site.origin, provider)
      assert.ok(softNavigation.sameDocument)
      assert.equal(softNavigation.outcome, "detail")
      assert.equal(
        softNavigation.browserRequests.some((req) => req.destination === "provider"),
        false,
      )
      if (id === "effect") {
        assert.equal(softNavigation.browserRequests.filter((req) => req.path === catalog + "_data/detail").length, 1)
      }
      provider.cors(true)
      console.log(id, "retry recent trades")
      const resourceRetry = await retryTrades(browser, site.origin, provider)
      console.log(id, "click with failed stats")
      const criticalClick503 = await failedClick(browser, site.origin, provider)
      report.cases[id] = { withoutCors: { directSsr, softNavigation }, resourceRetry, criticalClick503 }
    } finally {
      await site.close()
    }
  }
  await writeFile(process.env.QA_OUTPUT ?? "docs/qa/adopcion-transportes.json", JSON.stringify(report, null, 2) + "\n")
} finally {
  await browser?.close()
  await provider.close()
}
