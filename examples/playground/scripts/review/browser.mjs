import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { createServer } from "vite"
import { chromium, firefox, webkit } from "playwright"

let server
let browser
let base
const engine = process.env.ENGINE ?? "chromium"
const mode = process.env.MODE ?? "native"
before(async () => {
  server = await createServer({
    cacheDir: "node_modules/.vite-review-browser",
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
  })
  await server.listen()
  base = "http://127.0.0.1:" + server.httpServer.address().port
  browser = await { chromium, firefox, webkit }[engine].launch(
    engine === "chromium" ? { ignoreDefaultArgs: ["--disable-back-forward-cache"] } : {},
  )
})
after(async () => {
  await browser?.close()
  await server?.close()
})
async function atHome(t, init) {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, reducedMotion: "reduce" })
  t.after(() => page.close())
  await page.addInitScript((mode) => localStorage.setItem("adeptus:commit", mode), mode)
  if (init) await page.addInitScript(init)
  await page.goto(base)
  await page.locator("[data-project=atlas]").waitFor()
  return page
}
test("focus stays on the destination when the page replaces the loading view", async (t) => {
  const page = await atHome(t)
  await page.evaluate(() => {
    const move = navigation.navigate("/activity")
    void Promise.allSettled([move.committed, move.finished])
  })
  await page.locator(".activity-list li").first().waitFor()
  const active = await page.evaluate(() => [
    document.activeElement.tagName,
    document.activeElement.hasAttribute("data-router-focus"),
  ])
  assert.deepEqual(active, ["H1", true])
})
// A pressed link to a project whose data is held until the test lets it go.
async function heldProject(page) {
  const A = "/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d"
  const gate = Promise.withResolvers()
  await page.route("**/api" + A, async (route) => {
    await gate.promise
    await route.continue().catch(() => {})
  })
  const asked = page.waitForRequest((request) => new URL(request.url()).pathname === "/api" + A)
  await page.evaluate(() => document.querySelector("[data-project=atlas] a").click())
  await asked
  const arrived = () =>
    page.waitForFunction((A) => location.pathname === A && document.querySelector(".detail-heading") !== null, A)
  return { release: () => gate.resolve(), arrived }
}
test("a field the reader types in while a screen loads keeps the focus when it is shown", async (t) => {
  const page = await atHome(t)
  await page.evaluate(() => {
    const input = document.createElement("input")
    input.id = "shell-input"
    document.body.append(input)
  })
  const held = await heldProject(page)
  t.after(held.release)
  // WebKit's automation counts the cancelled first half of an emulated navigation as
  // under way until the second commits: a locator would wait for it.
  await page.evaluate(() => document.querySelector("#shell-input").focus())
  await page.keyboard.type("abc")
  held.release()
  await held.arrived()
  await page.keyboard.type("def")
  const active = await page.evaluate(() => [document.activeElement.id, document.querySelector("#shell-input").value])
  assert.deepEqual(active, ["shell-input", "abcdef"])
})
test("the focus moves to the new screen from the link that was pressed", async (t) => {
  const page = await atHome(t)
  await page.evaluate(() => document.querySelector("[data-project=atlas] a").focus())
  const held = await heldProject(page)
  t.after(held.release)
  held.release()
  await held.arrived()
  const active = await page.evaluate(() => [
    document.activeElement.tagName,
    document.activeElement.hasAttribute("data-router-focus"),
  ])
  assert.deepEqual(active, ["H2", true])
})
for (const method of ["pushState", "replaceState"]) {
  test("the URL and page stay in sync after history." + method, async (t) => {
    const page = await atHome(t)
    await page.evaluate((method) => history[method]({ widget: true }, "", "/activity"), method)
    // The demo responds after 600 ms. Wait for the activity list to replace the skeleton.
    await page.waitForFunction(
      () => location.pathname === "/activity" && document.querySelector(".activity-list"),
      undefined,
      { timeout: 3000 },
    )
  })
}
test("Back restores the horizontal scroll position", async (t) => {
  const page = await atHome(t)
  await page.addStyleTag({ content: "html{scroll-behavior:auto!important} body{min-width:2000px!important}" })
  await page.evaluate(() => window.scrollTo({ left: 350, top: 0, behavior: "instant" }))
  assert.equal(await page.evaluate(() => scrollX), 350)
  await page.evaluate(() => {
    const move = navigation.navigate("/projects/abc")
    void Promise.allSettled([move.committed, move.finished])
  })
  await page.waitForURL(base + "/projects/abc")
  await page.locator("#view h1").waitFor()
  await page.evaluate(() => window.scrollTo({ left: 0, top: 0, behavior: "instant" }))
  await page.evaluate(() => {
    const move = navigation.back()
    void Promise.allSettled([move.committed, move.finished])
  })
  await page.waitForURL(base + "/")
  await page.locator("[data-project=atlas]").waitFor()
  await page.waitForFunction(() => window.scrollX === 350, undefined, { timeout: 1500 })
})

test("HMR closes the controls’ scope before mounting them again", async (t) => {
  const page = await atHome(t, () => {
    window.controlSignals = []
    const add = EventTarget.prototype.addEventListener
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (this instanceof HTMLElement && this.id === "via-router" && type === "click") {
        window.controlSignals.push(options?.signal)
      }
      return add.call(this, type, listener, options)
    }
  })
  assert.deepEqual(await page.evaluate(() => window.controlSignals.map((signal) => signal?.aborted)), [false])
  const client = server.environments.client
  const main = await client.moduleGraph.getModuleByUrl("/src/entry.client.ts")
  assert.ok(main)
  await client.reloadModule(main)
  await page.waitForFunction(() => window.controlSignals.length === 2)
  assert.deepEqual(await page.evaluate(() => window.controlSignals.map((signal) => signal?.aborted)), [true, false])
  await page.locator("[data-project=atlas]").waitFor()
})
test("the selected artwork gets its view transition name from the clicked link", async (t) => {
  const page = await atHome(t)
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await page.evaluate(() => {
    const start = document.startViewTransition.bind(document)
    window.flights = []
    document.startViewTransition = (options) => {
      window.flights.push(
        [...document.querySelectorAll("[data-router-flight]")]
          .map((element) => element.style.viewTransitionName)
          .filter(Boolean),
      )
      return start(options)
    }
  })
  await page.locator("[data-project=atlas] a").first().click()
  await page.waitForFunction(() => window.flights.length > 0, undefined, { timeout: 5000 })
  assert.deepEqual(await page.evaluate(() => window.flights[0]), ["project-art"])
})
