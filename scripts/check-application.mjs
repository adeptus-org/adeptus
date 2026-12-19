// Exercise an application outside the workspace with production dependencies only.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { cp, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { chromium, webkit } from "playwright"
import { npmSync } from "./npm.mjs"
import { packRelease, releaseArchives } from "./pack-release.mjs"
import { checkTimings, checkProduction } from "./review/action-timings.mjs"

const project = await mkdtemp(join(tmpdir(), "adeptus-app-"))
const framework = new URL("../packages/adeptus/", import.meta.url)
const sessions = { SESSION_A: randomUUID(), SESSION_B: randomUUID() }

async function build() {
  const { devDependencies } = JSON.parse(await readFile(new URL("package.json", framework), "utf8"))
  const { effect, typescript, vite } = devDependencies
  const directory = process.env.ADEPTUS_RELEASE_DIR
  const archives = directory ? releaseArchives(directory) : packRelease(project)
  for (const name of ["core", "ui", "devtools"]) {
    await cp(archives["@adeptus/" + name], join(project, name + ".tgz"))
  }
  await cp(new URL("application-pilot/", import.meta.url), project, { recursive: true })
  // The generated browser entry must give custom services access to the
  // transport and keep that transport available after the first form POST.
  await rename(join(project, "src/app.ts"), join(project, "src/notes.ts"))
  await writeFile(
    join(project, "src/app.ts"),
    `
    import { Effect, Layer } from "effect"
    import { client as base, MyNotes } from "./notes"
    export * from "./notes"
    export const client = {
      ...base,
      provide: Layer.effectDiscard(Effect.map(MyNotes.fetcher, () => {
        document.documentElement.setAttribute("data-client-layer", "ready")
      })),
    }
  `,
  )
  await writeFile(
    join(project, "package.json"),
    JSON.stringify({
      name: "notes-consumer",
      type: "module",
      private: true,
      scripts: { typecheck: "adeptus sync && tsc --noEmit", build: "vp build" },
      dependencies: { "@adeptus/core": "file:./core.tgz", "@adeptus/ui": "file:./ui.tgz", effect },
      devDependencies: {
        "@adeptus/devtools": "file:./devtools.tgz",
        typescript,
        vite,
        "vite-plus": devDependencies["vite-plus"],
        "@types/node": devDependencies["@types/node"],
      },
    }),
  )
  const npm = (...args) => npmSync(args, { cwd: project, stdio: "inherit" })
  npm("install", "--prefer-offline", "--no-fund", "--no-audit")
  await checkTimings(project, sessions)
  npm("run", "typecheck")
  npm("run", "build")
  // Vite is an optional peer of the framework.
  npm("ci", "--omit=dev", "--omit=optional", "--prefer-offline", "--no-fund", "--no-audit")
  assert.ok(existsSync(join(project, "node_modules/@adeptus/ui")))
  assert.ok(!existsSync(join(project, "node_modules/@adeptus/devtools")))
  assert.ok(!existsSync(join(project, "node_modules/vite")))
}

async function serve(check) {
  const env = { ...process.env, ...sessions, HOST: "127.0.0.1", PORT: "0" }
  delete env.ORIGIN
  const child = spawn(process.execPath, ["dist/server/start.mjs"], {
    cwd: project,
    stdio: ["ignore", "pipe", "inherit"],
    env,
  })
  const closed = once(child, "close")
  const timeout = setTimeout(() => child.kill("SIGKILL"), 45_000)
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const match = /listening on port (\d+)/.exec(line)
      if (!match) continue
      await check("http://127.0.0.1:" + match[1])
      return
    }
    throw new Error("The built server exited before announcing its port")
  } finally {
    child.kill("SIGTERM")
    const [code] = await closed
    clearTimeout(timeout)
    assert.equal(code, 0)
  }
}

async function exercise(browser, origin, javaScriptEnabled) {
  const alice = await browser.newContext({ baseURL: origin, javaScriptEnabled })
  const bob = await browser.newContext({ baseURL: origin, javaScriptEnabled })
  try {
    await alice.addCookies([{ url: origin, name: "sid", value: sessions.SESSION_A, httpOnly: true }])
    await bob.addCookies([{ url: origin, name: "sid", value: sessions.SESSION_B, httpOnly: true }])
    const page = await alice.newPage()
    page.setDefaultTimeout(10_000)
    const errors = []
    let reads = 0
    page.on("pageerror", (error) => errors.push(error.message))
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/reads/notes") reads++
    })
    const path = "/account/notes"
    const ready = () => page.locator(javaScriptEnabled ? "[data-app-ready]" : "h1").waitFor()
    // The Navigation API cancels the document navigation for enhanced forms.
    // Wait for the action's own response and DOM, not Playwright's navigation.
    const click = async (label) => {
      const button = page.getByRole("button", { name: label })
      if (javaScriptEnabled) await button.evaluate((element) => element.click())
      else await button.click()
    }
    const submit = async (label, status = javaScriptEnabled ? 200 : 303) => {
      const [posted] = await Promise.all([
        page.waitForResponse((response) => response.request().method() === "POST"),
        click(label),
      ])
      assert.equal(posted.status(), status)
      assert.equal(await posted.headerValue("x-adeptus-action-timing"), null)
      assert.equal(await posted.request().headerValue("x-adeptus-action-timing"), null)
    }
    const first = await page.goto(path)
    assert.equal(first.status(), 200)
    const html = await first.text()
    assert.match(html, /<header>My account<\/header>/)
    assert.match(html, /<h1>Notes<\/h1>/)
    assert.ok(!html.includes(sessions.SESSION_A))
    await ready()
    assert.equal(await page.locator("[data-adeptus-devtools]").count(), 0)
    if (javaScriptEnabled) assert.equal(await page.locator("html").getAttribute("data-client-layer"), "ready")
    assert.equal(reads, 0, "Hydration must reuse the server's query result")
    await page.getByLabel("New title").fill("   ")
    if (javaScriptEnabled) {
      await click("Create")
      await page.waitForFunction(() => document.querySelector('[data-router-action="failed"]'))
    } else {
      await submit("Create", 422)
      await page.locator('[aria-invalid="true"]').waitFor()
    }
    await page.goto(path)
    await ready()
    assert.equal(await page.locator("h2").count(), 0)
    await page.getByLabel("New title").fill("  First note ")
    await submit("Create")
    await page.waitForFunction(() => document.querySelector("h2")?.textContent === "First note")
    assert.equal(await page.getByLabel("New title").inputValue(), "")
    assert.equal(reads, javaScriptEnabled ? 1 : 0, "Only enhanced submissions refresh by query")
    const id = await page.evaluate(() => document.querySelector('[name="id"]').value)
    const other = await bob.request.get(path)
    assert.equal(other.status(), 200)
    assert.ok(!(await other.text()).includes("First note"))
    const data = await bob.request.get("/reads/notes?args=%7B%7D")
    assert.deepEqual(await data.json(), [])
    const denied = await bob.request.post(path, {
      headers: { origin },
      form: { intent: "edit", id, title: "Forbidden" },
    })
    assert.equal(denied.status(), 403)
    await page.reload()
    await ready()
    assert.equal(await page.locator("h2").textContent(), "First note")
    await page.getByLabel("Title", { exact: true }).fill("Changed note")
    await submit("Edit")
    await page.waitForFunction(() => document.querySelector("h2")?.textContent === "Changed note")
    await page.reload()
    await ready()
    assert.equal(await page.locator("h2").textContent(), "Changed note")
    if (javaScriptEnabled)
      await page.evaluate(() => {
        window.beforeDelete = document
      })
    await submit("Delete")
    await page.waitForURL(path + "?deleted=1", { waitUntil: "commit" })
    await page.waitForFunction(() => document.querySelector("h1") && !document.querySelector("h2"))
    if (javaScriptEnabled) assert.ok(await page.evaluate(() => window.beforeDelete === document))
    await page.reload()
    await ready()
    assert.equal(await page.locator("h2").count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await alice.close()
    await bob.close()
  }
}

try {
  await build()
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      await serve(async (origin) => {
        await checkProduction(origin)
        const guest = await fetch(origin + "/reads/notes?args=%7B%7D")
        assert.equal(guest.status, 401)
        await guest.body?.cancel()
        await exercise(browser, origin, true)
        await exercise(browser, origin, false)
      })
      console.log(engine.name(), "passed SSR, layouts, CRUD and session isolation with and without JavaScript.")
    } finally {
      await browser.close()
    }
  }
} finally {
  await rm(project, { recursive: true, force: true })
}
