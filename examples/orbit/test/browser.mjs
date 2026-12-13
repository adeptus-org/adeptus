// Exercise the public example on a private origin, with its own notebook.
// Keep Playwright interception off: we want the real browser cache.
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { setTimeout as sleep } from "node:timers/promises"
import { chromium, webkit } from "playwright"
import { createServer, preview } from "vite-plus"

const root = fileURLToPath(new URL("../", import.meta.url))
const cacheDir = await mkdtemp(join(tmpdir(), "orbit-browser-"))
const production = process.env.BUILT === "1"
const server = production
  ? await preview({ root, preview: { port: 5481, open: false }, logLevel: "error" })
  : await createServer({ root, cacheDir, server: { port: 5481, open: false, watch: null }, logLevel: "error" })
const waitFor = (page, selector) => page.locator(selector).waitFor({ state: "attached" })
const click = (page, name) => page.locator("#view").getByRole("button", { name, exact: true }).click()
const nav = (page, href) => page.locator("nav a[href='" + href + "']").click()
const inChannel = (page, channel, name) =>
  page
    .locator('[data-channel="' + channel + '"]')
    .getByRole("button", { name })
    .click()

async function ssr(base) {
  const response = await fetch(base + "streaming?mode=reverse")
  assert.equal(response.status, 200)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let html = ""
  while ((html.match(/data-packet="loading"/g) ?? []).length < 3) {
    const { value, done } = await reader.read()
    if (done) break
    html += value
  }
  assert.equal((html.match(/data-packet="loading"/g) ?? []).length, 3)
  assert.ok(!html.includes("<template data-router-patch="), "The shell must arrive before its patches")
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    html += value
  }
  const packets = [...html.matchAll(/<template data-router-patch="[^"]*?r\d+-(\w+)"/g)].map((m) => m[1])
  assert.deepEqual(packets, ["thermal", "attitude"])
  assert.ok(!html.includes("8,2 GHz"), "No-store sensor must not leak into the reusable stream")
  console.log("SSR shell and out-of-order patches", packets)
}

async function exercise(engine, address) {
  const browser = await engine.launch()
  const issues = []
  const consolePage = async (path) => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 970 } })
    page.setDefaultTimeout(8000)
    page.on("pageerror", (error) => issues.push(error.message))
    page.on("console", (msg) => {
      if (msg.text().includes("[ui-sdk]")) issues.push(msg.text())
    })
    await page.goto(address + path, { timeout: 30000 })
    await waitFor(page, "html[data-app-ready]")
    await waitFor(page, '.connection[data-state="online"]')
    return page
  }
  try {
    const page = await consolePage("")
    const selected = (id) => waitFor(page, '.sat-row[data-id="' + id + '"][data-active="true"]')
    await selected("aura")
    await waitFor(page, ".passes li:last-child")
    const canvas = await page.locator(".planet canvas").elementHandle()
    await click(page, "Destacar Terra")
    await click(page, "Ordenar por señal")
    await page.locator('.sat-row[data-id="terra"] a').click()
    await selected("terra")
    await waitFor(page, '.sat-row[data-id="terra"] button[aria-pressed="true"]')
    assert.equal(await canvas.evaluate((el) => el.isConnected), true)
    await page.getByRole("switch", { name: "Trayectorias" }).click()
    await waitFor(page, 'canvas[data-paths="off"]')
    await click(page, "Ampliar mapa")
    await waitFor(page, ".planet.expanded")
    await click(page, "Cerrar mapa")
    await page.locator(".metric-choice").filter({ hasText: "Latencia" }).click()
    await waitFor(page, '[data-reading="latency"]')
    await click(page, "Pausar señal")
    await waitFor(page, '.connection[data-state="paused"]')
    const sequence = await page.locator(".connection time").textContent()
    await sleep(1500)
    assert.equal(await page.locator(".connection time").textContent(), sequence)
    await click(page, "Reanudar señal")
    await waitFor(page, '.connection[data-state="online"]')
    await waitFor(page, '.metric-choice[aria-checked="true"]')
    await waitFor(page, ".passes li:last-child")
    const passes = page.waitForResponse((r) => new URL(r.url()).pathname === "/lab-api/passes")
    // Navigation API intercepts the POST. Wait for the invalidated query, not a document load.
    await page.getByRole("button", { name: "Actualizar pases" }).click({ noWaitAfter: true })
    assert.equal((await passes).status(), 200)
    await page.goBack()
    await selected("aura")
    await waitFor(page, '[data-reading="latency"]')
    await waitFor(page, '.tracks[aria-checked="false"]')
    assert.equal(await canvas.evaluate((el) => el.isConnected && el.dataset.paths === "off"), true)

    // A new monitor gets fresh controls while the shell keeps both links.
    const connection = await page.locator(".connection").elementHandle()
    await nav(page, "/operaciones")
    await waitFor(page, '[data-channel="ws"][data-state="online"]')
    await page.locator(".planet canvas").waitFor({ state: "detached" })
    assert.equal(await canvas.evaluate((el) => el.isConnected), false)
    await nav(page, "/")
    await selected("aura")
    await waitFor(page, '.tracks[aria-checked="true"]')
    await waitFor(page, 'canvas[data-paths="on"]')
    await waitFor(page, '[data-reading="signal"]')
    assert.equal(await connection.evaluate((el) => el.isConnected), true)
    if (!production) {
      const inspector = page.locator("[data-adeptus-devtools]")
      await inspector.locator(".launcher").first().click()
      await inspector.getByRole("button", { name: "Pick", exact: true }).click()
      await waitFor(page, "[data-adeptus-picker]")
      await page.locator('.sat-row[data-id="aura"] strong').click()
      const detail = inspector.locator(".xray-card")
      await detail.getByText('Explicit key "aura"', { exact: true }).waitFor()
      await detail.getByText("Local state", { exact: true }).waitFor()
      await page.reload()
      await waitFor(page, "html[data-app-ready]")
    }
    console.log(engine.name(), "keyed local state, controlled inputs, history, SSE playback, action, canvas")
    await nav(page, "/operaciones")
    const peer = await consolePage("operaciones")
    for (const p of [page, peer]) {
      await waitFor(p, '[data-channel="ws"][data-state="online"]')
      await p.locator('[data-stat="Consolas"]').filter({ hasText: "2" }).waitFor()
      await click(p, "Editar nota")
    }
    const v = Number(await peer.locator("[data-version]").getAttribute("data-version"))
    const note = "Pase de prueba " + engine.name()
    await peer.locator("textarea").fill("edición simultánea")
    await page.locator("textarea").fill(note)
    await click(page, "Guardar")
    await waitFor(peer, '[data-version="' + (v + 1) + '"]')
    assert.equal(await peer.locator("textarea").inputValue(), "edición simultánea")
    assert.equal(await peer.locator(".current-note").textContent(), note)
    await click(peer, "Guardar")
    await peer.locator(".feedback").filter({ hasText: "Conflicto" }).waitFor()
    await click(peer, "Cargar v" + (v + 1))
    assert.equal(await peer.locator("textarea").inputValue(), note)
    await inChannel(peer, "ws", "Pausar")
    await waitFor(peer, '[data-channel="ws"][data-state="paused"]')
    await page.locator("textarea").fill(note + " 2")
    await click(page, "Guardar")
    await waitFor(page, '[data-version="' + (v + 2) + '"]')
    await inChannel(peer, "ws", "Reanudar")
    await waitFor(peer, '[data-version="' + (v + 2) + '"]')
    await peer.close()
    await page.bringToFront()
    await page.locator('[data-stat="Consolas"]').filter({ hasText: "1" }).waitFor()
    for (const channel of ["sse", "ws"]) {
      await inChannel(page, channel, "Simular corte")
      await waitFor(page, '[data-channel="' + channel + '"][data-state="offline"]')
      await waitFor(page, '[data-channel="' + channel + '"][data-state="online"]')
    }
    await page.waitForFunction(() => Number(document.querySelector('[data-stat="Recuperadas"]').textContent) > 0)
    console.log(engine.name(), "two consoles, stale writes, disconnect, replay, rejoin")
    await nav(page, "/streaming")
    await page.locator(".mode-picker a").filter({ hasText: "Red lenta" }).click()
    await page.locator('[data-packet="loading"]').first().waitFor()
    await page.locator(".mode-picker a").filter({ hasText: "Fallo parcial" }).click()
    await waitFor(page, '[data-packet="error"]')
    await page.locator('[data-packet="ready"]').nth(1).waitFor()
    await page.getByText("Restablecer sensores").click()
    await page.locator('[data-packet="ready"]').nth(2).waitFor()
    assert.equal(await page.locator('[data-packet="error"]').count(), 0)
    const noStoreRead = page.waitForResponse((r) => r.url().includes("/lab-api/spectrum?"))
    await page.reload()
    assert.match((await noStoreRead).headers()["cache-control"], /no-store/)
    await page.locator('[data-packet="ready"]').nth(2).waitFor()
    await page.setViewportSize({ width: 375, height: 812 })
    for (const href of ["/cache", "/operaciones", "/"]) {
      await nav(page, href)
      await waitFor(page, 'nav a[href="' + href + '"][aria-current="page"]')
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), href)
    }
    assert.deepEqual(issues, [])
    console.log(engine.name(), "cancellation, partial failure, recovery, SSR no-store, mobile layout")
  } finally {
    await browser.close()
  }
}

try {
  if (!production) await server.listen()
  const address = server.resolvedUrls.local[0]
  await ssr(address)
  for (const engine of [chromium, webkit]) await exercise(engine, address)
} finally {
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
