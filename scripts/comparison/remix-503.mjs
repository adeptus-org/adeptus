import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { once } from "node:events"
import { cp, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { chromium } from "playwright"
import { fixture, latency } from "./servers.mjs"

const project = fileURLToPath(new URL("../../", import.meta.url))
const source = join(project, "examples/remix-market")
const temporary = await mkdtemp(join(tmpdir(), "remix-503-"))
const app = join(temporary, "examples/remix-market")
const catalog = "/public-demo/"
const btc = catalog + "item/BTC-USD"
const eth = catalog + "item/ETH-USD"
const marketHeader = "X-Market-View"

const resolver = `  async resolveFrame(src, options) {
    let errorPage: Response | undefined
    try {
      return await defaultResolveFrame(src, options, {
        async fetch(url, init) {
          const response = await fetch(url, init)
          if (response.status === 503 &&
              response.headers.get("X-Market-View") === "route-error" &&
              response.headers.get("Content-Type")?.split(";")[0].trim() === "text/html") {
            errorPage = response
          }
          return response
        },
      })
    } catch (error) {
      if (!errorPage || options?.signal?.aborted) throw error
      return errorPage
    }
  },`

async function edit(file, before, after) {
  const path = join(app, file)
  const contents = await readFile(path, "utf8")
  assert.equal(contents.split(before).length, 2, `Expected one occurrence in ${file}`)
  await writeFile(path, contents.replace(before, after))
}

async function addRecovery() {
  await edit("app/assets/entry.ts", "import { run }", "import { defaultResolveFrame, run }")
  await edit("app/assets/entry.ts", "const app = run({", "const app = run({\n" + resolver)
  await edit(
    "server.tsx",
    "const response = (status = 200) => ({ status })",
    "const response = (status = 200, headers: Record<string, string> = {}) => ({ status, headers })",
  )
  await edit(
    "server.tsx",
    "error.status === 404 ? missing() : unavailable(error), response(errorStatus(error))",
    'error.status === 404 ? missing() : unavailable(error), response(errorStatus(error), error.status === 503 ? { "X-Market-View": "route-error" } : {})',
  )
}

async function serve(upstream) {
  const env = {
    ...process.env,
    QA_REMIX_BUILD_DIR: join(app, "dist"),
    QA_REST_ORIGIN: upstream,
    NODE_ENV: "production",
  }
  await promisify(execFile)(process.execPath, ["build.mjs"], { cwd: app, env })
  const child = spawn(process.execPath, ["dist/server.mjs"], {
    cwd: app,
    env: { ...env, HOST: "127.0.0.1", PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  })
  const exited = once(child, "exit")
  const close = async () => {
    child.kill("SIGTERM")
    await exited
  }
  try {
    const [message] = await Promise.race([
      once(child.stdout, "data"),
      exited.then(() => {
        throw new Error("Server exited before binding")
      }),
    ])
    const url = new URL(String(message).trim().split(/\s+/).at(-1))
    assert.ok(Number(url.port) > 0)
    return { origin: url.origin, close }
  } catch (error) {
    await close()
    throw error
  }
}

const upstream = await fixture()
const browser = await chromium.launch()

async function openCatalog(origin) {
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  await page.goto(origin + catalog)
  await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
  await page.evaluate(() => {
    window.sameDocumentProbe = true
  })
  return page
}

async function view(page) {
  return page.evaluate(() => ({
    path: location.pathname,
    sameDocument: window.sameDocumentProbe === true,
    heading: document.querySelector("h1")?.textContent,
    alert:
      [...document.querySelectorAll('[role="alert"]')].find((el) => el.getClientRects().length)?.textContent.trim() ??
      null,
    catalog: !!document.querySelector('[data-testid="catalog"]'),
    retry: [...document.querySelectorAll("button")].some(
      (el) => el.getClientRects().length && el.textContent === "Retry",
    ),
  }))
}

const click = (page, path) =>
  page
    .locator(`a[href="${path}"]`)
    .first()
    .evaluate((anchor) => anchor.click())
const readyTrades = '[data-testid="trades"][data-state="Ready"] [data-trade-id]'
const routesRead = (offset) => upstream.log.slice(offset).map(({ path }) => path)

async function probe503(origin, variant) {
  const page = await openCatalog(origin)
  try {
    const start = upstream.log.length
    upstream.faults.set("stats", 503)
    const received = page.waitForResponse((res) => res.url() === origin + btc)
    await click(page, btc)
    const response = await received
    assert.equal(response.status(), 503)
    await delay(1800)
    const failed = await view(page)
    const failureReads = routesRead(start)
    assert.equal(failed.path, btc)
    assert.ok(failed.sameDocument)
    assert.equal(failed.retry, variant)
    assert.equal(failed.catalog, !variant)
    if (variant) assert.match(failed.alert, /Market unavailable/)
    else assert.equal(failed.alert, null)

    upstream.faults.clear()
    const recoveryStart = upstream.log.length
    if (variant) await page.getByRole("button", { name: "Retry", exact: true }).click()
    else await page.reload()
    await page.locator(readyTrades).first().waitFor()
    const recovered = await view(page)
    assert.equal(recovered.heading, "BTC-USD")
    assert.equal(recovered.sameDocument, variant)
    return {
      wireStatus: response.status(),
      ownViewHeader: await response.headerValue(marketHeader),
      afterResponseMs: 1800,
      failed,
      failureReads,
      recovery: {
        action: variant ? "in-page retry" : "document reload",
        ...recovered,
        reads: routesRead(recoveryStart),
      },
    }
  } finally {
    upstream.faults.clear()
    await page.close()
  }
}

async function superseded(origin) {
  const page = await openCatalog(origin)
  const hold = upstream.hold("/products/BTC-USD/stats")
  try {
    const start = upstream.log.length
    upstream.faults.set("stats", 503)
    const canceled = page.waitForEvent("requestfailed", { predicate: (request) => request.url() === origin + btc })
    await click(page, btc)
    await Promise.race([
      hold.entered,
      delay(7000, undefined, { ref: false }).then(() => {
        throw Error("BTC stats was never requested")
      }),
    ])
    upstream.faults.clear()
    await click(page, eth)
    await page.getByRole("heading", { name: "ETH-USD", exact: true }).waitFor()
    hold.release()
    const first = await canceled
    await page.locator(readyTrades).first().waitFor()
    await delay(latency.stats + 100)
    const screen = await view(page)
    assert.equal(screen.path, eth)
    assert.equal(screen.heading, "ETH-USD")
    assert.ok(screen.sameDocument)
    assert.equal(screen.alert, null)
    return { firstRequest: btc, firstRequestFailure: first.failure()?.errorText, ...screen, reads: routesRead(start) }
  } finally {
    hold.release()
    upstream.faults.clear()
    await page.close()
  }
}

try {
  await mkdir(app, { recursive: true })
  for (const name of ["app", "server.tsx", "build.mjs", "tsconfig.json", "package.json"]) {
    await cp(join(source, name), join(app, name), { recursive: true })
  }
  await symlink(join(source, "node_modules"), join(app, "node_modules"), "dir")
  await symlink(join(project, "examples/shared-market"), join(temporary, "examples/shared-market"), "dir")
  await symlink(join(project, "src"), join(temporary, "src"), "dir")
  const lock = JSON.parse(await readFile(join(source, "package-lock.json"), "utf8")).packages
  const report = {
    created: new Date().toISOString(),
    node: process.version,
    chromium: browser.version(),
    remix: lock["node_modules/remix"].version,
    source: "https://docs.remix.run/streaming-ui-with-frames/#resolve-frames-in-the-browser",
    reproduce: "node scripts/comparison/remix-503.mjs",
    provider: "local Coinbase fixture",
    latencyMs: latency,
    mitigation: {
      server: "Emit X-Market-View: route-error only on the app-rendered 503 market detail error page.",
      client: resolver.trim(),
      scope: "Temporary copy only. The production build, routes and shared provider adapter are otherwise identical.",
    },
  }
  for (const variant of ["baseline", "withResolver"]) {
    if (variant === "withResolver") await addRecovery()
    const site = await serve(upstream.origin)
    try {
      report[variant] = {
        click503: await probe503(site.origin, variant === "withResolver"),
        superseded: await superseded(site.origin),
      }
    } finally {
      await site.close()
    }
  }
  const path = join(project, "docs/qa/remix-recuperacion-503.json")
  await writeFile(path, JSON.stringify(report, null, 2) + "\n")
  console.log(path)
} finally {
  await browser.close()
  await upstream.close()
  await rm(temporary, { recursive: true, force: true })
}
