// The devtools bridge and MCP endpoint drive the app: whatever host Vite listens on,
// only loopback connections from this machine reach them.
import { mkdtempSync, realpathSync, rmSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Connect, Plugin, ViteDevServer } from "vite"
import { afterEach, expect, it, vi } from "vitest"
import { adeptus, type AdeptusOptions } from "../../src/vite"

const attached = vi.hoisted(() => ({ count: 0 }))
vi.mock("../../src/vite/DevtoolsBridge", () => ({
  loadBridge: async () => ({
    attachDevtoolsBridge: () => {
      attached.count++
    },
  }),
}))

const roots: Array<string> = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** The middlewares the plugin installs on a dev server listening on every interface. */
async function middlewares(devtools: NonNullable<AdeptusOptions["devtools"]>) {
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
    // The server environment may run in another runtime (workerd): the bridge never goes through it.
    ssrLoadModule: () => Promise.reject(new Error("The server environment is not runnable in this process")),
  }
  const config = plugin.config as (config: object, env: object) => unknown
  config({ root }, { command: "serve", mode: "development" })
  const configure = plugin.configureServer as (server: ViteDevServer) => Promise<unknown>
  await configure(vite as unknown as ViteDevServer)
  return installed
}

const call = (handlers: ReadonlyArray<Connect.NextHandleFunction>, url: string) => {
  let status = 0
  let passed = false
  const req = {
    url,
    method: "POST",
    headers: { host: "192.168.1.20:5173" },
    socket: { remoteAddress: "192.168.1.30", localAddress: "192.168.1.20", localPort: 5173 },
  } as unknown as IncomingMessage
  const res = {
    writeHead: (code: number) => ({
      end: () => {
        status = code
      },
    }),
  } as unknown as ServerResponse
  for (const handle of handlers)
    handle(req, res, () => {
      passed = true
    })
  return { status, passed }
}

it("keeps the bridge and MCP local even with a legacy remoteBridge config", async () => {
  const legacy = { actions: false, remoteBridge: true }
  for (const devtools of [true, {}, legacy] as const) {
    const handlers = await middlewares(devtools)
    for (const path of ["/__adeptus/mcp", "/__adeptus/devtools/tabs"]) {
      expect(call(handlers, path)).toEqual({ status: 403, passed: false })
    }
    expect(call(handlers, "/orders")).toEqual({ status: 0, passed: true })
  }
})

it("attaches the bridge in the Vite process, whatever runs the server environment", async () => {
  const before = attached.count
  await middlewares(true)
  expect(attached.count).toBe(before + 1)
})
