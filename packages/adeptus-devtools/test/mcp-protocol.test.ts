import { describe, expect, it } from "vitest"
import { BRIDGE_PATHS } from "../src/BridgeProtocol"
import { mcpHandler } from "../src/vite/BridgeMcp"
import { createBridgeSessions } from "../src/vite/BridgeSessions"
import packageJson from "../package.json" with { type: "json" }
import { connect, messages } from "./support/mcp"

const url = `http://localhost${BRIDGE_PATHS.mcp}`
const json = { "content-type": "application/json", accept: "application/json, text/event-stream" }

describe("Vite MCP endpoint", () => {
  it("negotiates the protocol version and reports the package version", async () => {
    const client = await connect(createBridgeSessions(), "2025-06-18")
    expect(client.hello).toMatchObject({
      result: { protocolVersion: "2025-06-18", serverInfo: { name: "adeptus-devtools", version: packageJson.version } },
    })
    await client.dispose()
    const old = await connect(createBridgeSessions(), "2024-11-05")
    expect(old.hello).toMatchObject({ result: { protocolVersion: "2024-11-05" } })
    await old.dispose()
  })

  it("answers ping, acknowledges notifications with 202 and refuses other methods with 405", async () => {
    const client = await connect(createBridgeSessions())
    expect(await client.rpc("ping")).toMatchObject({ jsonrpc: "2.0", result: {} })
    const notified = await client.post({ jsonrpc: "2.0", method: "notifications/initialized" })
    expect(notified.status).toBe(202)
    expect(await notified.text()).toBe("")
    expect(await client.rpc("no/such/method")).toMatchObject({ error: { code: -32601 } })
    const get = await mcpHandler(createBridgeSessions(), { path: BRIDGE_PATHS.mcp }).handler(new Request(url))
    expect(get.status).toBe(405)
    expect(get.headers.get("allow")).toContain("POST")
    await client.dispose()
  })

  it("reports invalid arguments as tool errors the agent can correct, and unknown tools as errors", async () => {
    const client = await connect(createBridgeSessions())
    expect(await client.call("set_chaos_rule", { match: 1 }, true)).toContain("match")
    expect(await client.call("navigate", { href: "https://example.invalid/" }, true)).toContain("path within the app")
    expect(await client.rpc("tools/call", { name: "missing", arguments: {} })).toHaveProperty("error")
    await client.dispose()
  })

  it("refuses JSON-RPC batches and malformed requests as invalid", async () => {
    const client = await connect(createBridgeSessions())
    const batch = await client.post([
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", id: 2, method: "ping" },
    ])
    expect(await messages(batch)).toMatchObject([{ error: { code: -32600 } }])
    await client.dispose()
  })

  it("refuses a request that carries a browser origin", async () => {
    const { handler, dispose } = mcpHandler(createBridgeSessions(), { path: BRIDGE_PATHS.mcp })
    const response = await handler(
      new Request(url, {
        method: "POST",
        headers: { ...json, origin: "https://evil.example" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      }),
    )
    expect(response.status).toBe(403)
    await dispose()
  })

  it("lists tools with schemas derived from Schema, descriptions and read or write hints", async () => {
    const client = await connect(createBridgeSessions())
    const listed = await client.rpc("tools/list")
    const tools = (
      listed as {
        result: {
          tools: ReadonlyArray<{
            name: string
            annotations: Record<string, boolean>
            inputSchema: { properties: Record<string, { description?: string }>; required?: ReadonlyArray<string> }
          }>
        }
      }
    ).result.tools
    const byName = new Map(tools.map((tool) => [tool.name, tool]))
    expect([...byName.keys()]).toEqual(
      expect.arrayContaining([
        "list_tabs",
        "get_snapshot",
        "get_trace",
        "get_console",
        "get_dom",
        "wait_for_idle",
        "export_vitest",
        "get_recording",
        "navigate",
        "back",
        "forward",
        "reload",
        "clear_journal",
      ]),
    )
    expect(byName.get("get_trace")?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false })
    expect(byName.get("navigate")?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false })
    expect(byName.get("clear_journal")?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
    const navigate = byName.get("navigate")?.inputSchema
    expect(navigate?.required).toEqual(["href"])
    expect(navigate?.properties.href?.description).toContain("path within the app")
    expect(navigate?.properties.tabId?.description).toContain("list_tabs")
    await client.dispose()
  })
})
