import { writeFile } from "node:fs/promises"
import { chromium } from "playwright"
import { hydration } from "./dom-hydration.mjs"
import { navigation } from "./dom-navigation.mjs"
import { updates } from "./dom-updates.mjs"
import { effectSite, fixture, remixSite } from "./servers.mjs"

const browser = await chromium.launch()
try {
  const report = { at: new Date().toISOString(), engine: "chromium", version: browser.version(), sites: {} }
  for (const [name, build] of [
    ["effect", effectSite],
    ["remix", remixSite],
  ]) {
    const provider = await fixture()
    try {
      const site = await build(provider.origin)
      try {
        const startup = await hydration(browser, site.origin, provider)
        const detail = await updates(browser, site.origin, provider)
        const journeys = await navigation(browser, site.origin)
        report.sites[name] = { hydration: startup, detail, navigation: journeys }
      } finally {
        await site.close()
      }
    } finally {
      await provider.close()
    }
  }
  const output = process.env.QA_OUTPUT ?? "docs/qa/adopcion-identidad-dom.json"
  await writeFile(output, JSON.stringify(report, null, 2) + "\n")
  console.info(output)
} finally {
  await browser.close()
}
