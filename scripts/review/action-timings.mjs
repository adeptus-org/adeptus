// Look at the same event in an installed app, from HTTP through the browser and Vite bridge.
import assert from "node:assert/strict"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { pathToFileURL } from "node:url"
import { chromium } from "playwright"

const timing = "x-adeptus-action-timing"
const path = "/account/notes"
const request = (origin, overrides = {}) =>
  fetch(origin + path, {
    method: "POST",
    headers: {
      origin,
      [timing]: "1",
      "sec-fetch-site": "same-origin",
      accept: "application/vnd.adeptus.action+json",
      ...overrides,
    },
    body: new URLSearchParams({ intent: "create", title: "Test note" }),
  })

export async function checkProduction(origin) {
  const result = await request(origin)
  assert.equal(result.status, 403)
  assert.equal(result.headers.get(timing), null)
  await result.body?.cancel()
  const mcp = await fetch(origin + "/__adeptus/mcp", { method: "POST" })
  assert.notEqual(mcp.status, 200)
  await mcp.body?.cancel()
}

export async function checkTimings(project, sessions) {
  const { createServer } = await import(pathToFileURL(join(project, "node_modules/vite-plus/dist/index.js")))
  const config = join(project, "vite.config.ts")
  const source = await readFile(config, "utf8")
  const store = join(project, "src/store.server.ts")
  const db = await readFile(store, "utf8")
  await writeFile(store, db.replace('"notes.sqlite"', '":memory:"'))
  const before = process.env.SESSION_A
  process.env.SESSION_A = sessions.SESSION_A
  const start = async () =>
    (
      await createServer({
        root: project,
        logLevel: "error",
        server: { host: "127.0.0.1", port: 0 },
      })
    ).listen()
  let server
  let browser
  try {
    server = await start()
    const disabled = await request(new URL(server.resolvedUrls.local[0]).origin)
    assert.equal(disabled.headers.get(timing), null)
    await disabled.body?.cancel()
    await server.close()
    // Keep this setting for the production build. It must not enable any timings there.
    await writeFile(config, source.replace("adeptus()", "adeptus({ devtools: { actions: true } })"))
    server = await start()
    const origin = new URL(server.resolvedUrls.local[0]).origin
    for (const headers of [{ forwarded: "for=unknown" }, { origin: "https://other.test" }]) {
      for (const [method, route] of [
        ["POST", "/__adeptus/mcp"],
        ["GET", "/__adeptus/devtools/journal"],
      ]) {
        const denied = await fetch(origin + route, { method, headers })
        assert.equal(denied.status, 403)
        await denied.body?.cancel()
      }
    }
    for (const headers of [
      { "x-forwarded-host": "public.test" },
      { origin: "https://other.test" },
      { [timing]: "0" },
    ]) {
      const rejected = await request(origin, headers)
      assert.equal(rejected.headers.get(timing), null)
      await rejected.body?.cancel()
    }
    browser = await chromium.launch()
    const page = await browser.newPage({ baseURL: origin })
    await page.context().addCookies([{ url: origin, name: "sid", value: sessions.SESSION_A, httpOnly: true }])
    page.setDefaultTimeout(12_000)
    await page.goto(path)
    await page.waitForSelector("html[data-app-ready]")
    await page.locator("[data-adeptus-devtools] .launcher").click()
    // A private extra input is never echoed by the loader.
    await page
      .locator("#view form")
      .first()
      .evaluate((form) => {
        const input = document.createElement("input")
        input.type = "hidden"
        input.name = "internal"
        input.value = "private-form-example"
        form.append(input)
      })
    await page.getByLabel("New title").fill("Visit La Cumbre")
    const result = page.waitForResponse((r) => r.request().method() === "POST" && r.url() === origin + path)
    await page.getByRole("button", { name: "Create", exact: true }).evaluate((el) => el.click())
    const response = await result
    assert.equal(response.status(), 200)
    // The provisional headers Chromium reports first can lack what its network layer
    // adds later: read them all, once they have arrived.
    const raw = (await response.allHeaders())[timing] ?? null
    assert.ok(raw && raw.length <= 4096)
    assert.doesNotMatch(raw, /private|cookie|notes|title|intent|Cumbre/i)
    const report = JSON.parse(raw)
    assert.deepEqual(
      report.phases.map((part) => part.phase),
      ["services", "match", "body", "guard", "validation", "handler", "database", "encode", "release"],
    )
    await page.waitForFunction(() => document.querySelector("#view h2")?.textContent === "Visit La Cumbre")
    await page.waitForFunction(() => {
      const root = document.querySelector("[data-adeptus-devtools]")?.shadowRoot
      const row = Array.from(root?.querySelectorAll(".span-row") ?? []).find((el) => el.textContent.includes("Server "))
      if (row) {
        row.click()
        return true
      }
    })
    await page.waitForFunction(() => {
      const root = document.querySelector("[data-adeptus-devtools]")?.shadowRoot
      return root?.querySelector('.server-phase[data-phase="database"]') && root.querySelector(".causal-steps")
    })
    // A Streamable HTTP MCP session: initialize once, then call tools within it.
    let mcpSession
    let id = 0
    const mcp = async (message) => {
      const response = await fetch(origin + "/__adeptus/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(mcpSession !== undefined && { "mcp-session-id": mcpSession, "mcp-protocol-version": "2025-11-25" }),
        },
        body: JSON.stringify(message),
      })
      mcpSession ??= response.headers.get("mcp-session-id") ?? undefined
      const body = await response.text()
      assert.ok(!body.includes("private-form-example") && !body.includes(sessions.SESSION_A))
      if (body === "") return undefined
      if (!response.headers.get("content-type")?.includes("text/event-stream")) return JSON.parse(body)
      return JSON.parse(
        body
          .split("\n")
          .find((line) => line.startsWith("data: "))
          .slice(6),
      )
    }
    await mcp({
      jsonrpc: "2.0",
      id: ++id,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "qa-application", version: "1" } },
    })
    await mcp({ jsonrpc: "2.0", method: "notifications/initialized" })
    const rpc = async (name, args = {}) => {
      const { result, error } = await mcp({
        jsonrpc: "2.0",
        id: ++id,
        method: "tools/call",
        params: { name, arguments: args },
      })
      assert.ok(!error && !result.isError, JSON.stringify(error ?? result.content[0].text))
      return JSON.parse(result.content[0].text).events
    }
    let operationId
    for (let retry = 0; retry < 50 && !operationId; retry++) {
      await delay(50)
      operationId = (await rpc("get_trace")).find((e) => e._tag === "ActionRun" && e.server)?.operationId
    }
    assert.ok(operationId)
    const chain = await rpc("get_chain", { operationId })
    const runs = chain.filter((e) => e._tag === "ActionRun")
    assert.deepEqual(
      runs.map((e) => e.status),
      ["pending", "done"],
    )
    assert.ok(!runs.some((run) => "fields" in run))
    assert.deepEqual(runs[1].server, report)
    assert.ok(chain.some((e) => e._tag === "LoaderEnded") && chain.some((e) => e.phase === "dom-patch"))
    console.log("Action timing passed HTTP, drawer, MCP, refresh, redaction and opt-in checks.")
  } finally {
    await browser?.close()
    await server?.close()
    if (before === undefined) delete process.env.SESSION_A
    else process.env.SESSION_A = before
    await writeFile(store, db)
  }
}
