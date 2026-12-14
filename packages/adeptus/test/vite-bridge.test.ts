// The devtools bridge and MCP endpoint drive the app: whatever host Vite listens on,
// only loopback connections from this machine reach them unless the app opts in.
import { mkdtempSync, realpathSync, rmSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Connect, Plugin, ViteDevServer } from "vite"
import { afterEach, expect, it } from "vitest"
import { adeptus, type AdeptusOptions } from "../src/vite"

const roots: Array<string> = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** The middlewares the plugin installs on a dev server listening on every interface. */
async function middlewares(devtools: AdeptusOptions["devtools"]) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "adeptus-bridge-")))
  roots.push(root)
  const [plugin] = adeptus({ devtools }).flat() as Array<Plugin>
  const installed: Array<Connect.NextHandleFunction> = []
  const vite = {
    config: { server: { host: "0.0.0.0" }, logger: { error: () => undefined } },
    middlewares: { use: (handler: Connect.NextHandleFunction) => installed.push(handler) },
    watcher: { on: () => vite.watcher },
    ws: { on: () => undefined },
    environments: {},
    ssrLoadModule: async () => ({ attachDevtoolsBridge: () => undefined }),
  }
  const config = plugin.config as (config: object, env: object) => unknown
  config({ root }, { command: "serve", mode: "development" })
  const configure = plugin.configureServer as (server: ViteDevServer) => Promise<unknown>
  await configure(vite as unknown as ViteDevServer)
  return installed
}

const call = (handlers: ReadonlyArray<Connect.NextHandleFunction>, remoteAddress: string) => {
  let status = 0
  let passed = false
  const req = {
    url: "/__adeptus/mcp", method: "POST", headers: { host: "192.168.1.20:5173" },
    socket: { remoteAddress, localAddress: "192.168.1.20", localPort: 5173 },
  } as unknown as IncomingMessage
  const res = { writeHead: (code: number) => ({ end: () => { status = code } }) } as unknown as ServerResponse
  for (const handle of handlers) handle(req, res, () => { passed = true })
  return { status, passed }
}

it("refuses the bridge to another machine whenever devtools is on", async () => {
  for (const devtools of [true, {}] as const) {
    expect(call(await middlewares(devtools), "192.168.1.30")).toEqual({ status: 403, passed: false })
  }
})

it("serves the bridge on the network only when the app opts in", async () => {
  expect(call(await middlewares({ remoteBridge: true }), "192.168.1.30").status).toBe(0)
})
