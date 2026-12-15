import { Schema } from "effect"
import { expect } from "vitest"
import { BRIDGE_PATHS } from "../../src/BridgeProtocol"
import { mcpHandler } from "../../src/vite/BridgeMcp"
import type { BridgeSessions } from "../../src/vite/BridgeSessions"

const ToolResult = Schema.Struct({
  result: Schema.Struct({
    content: Schema.NonEmptyArray(Schema.Struct({ text: Schema.String })),
    isError: Schema.optionalKey(Schema.Boolean),
  }),
})
const decodeResult = Schema.decodeUnknownSync(ToolResult)

/** The JSON-RPC messages of a response, whether sent as JSON or as server-sent events. */
export const messages = async (response: Response): Promise<ReadonlyArray<unknown>> => {
  const text = await response.text()
  if (text === "") return []
  if (!response.headers.get("content-type")?.includes("text/event-stream")) return [JSON.parse(text)]
  return text
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)))
}

/** An MCP client over the endpoint's web handler, with no HTTP server in between. */
export const connect = async (sessions: BridgeSessions, protocolVersion = "2025-11-25") => {
  const { handler, dispose } = mcpHandler(sessions, { path: BRIDGE_PATHS.mcp })
  let session: string | undefined
  let id = 0
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    handler(
      new Request(`http://localhost${BRIDGE_PATHS.mcp}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(session !== undefined && { "mcp-session-id": session, "mcp-protocol-version": protocolVersion }),
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    )
  const initialized = await post({
    jsonrpc: "2.0",
    id: ++id,
    method: "initialize",
    params: { protocolVersion, capabilities: {}, clientInfo: { name: "test", version: "1" } },
  })
  session = initialized.headers.get("mcp-session-id") ?? undefined
  const [hello] = await messages(initialized)
  await post({ jsonrpc: "2.0", method: "notifications/initialized" })
  const rpc = async (method: string, params?: unknown) => {
    const [reply] = await messages(
      await post({ jsonrpc: "2.0", id: ++id, method, ...(params !== undefined && { params }) }),
    )
    return reply
  }
  /** Calls a tool, checks whether it failed as expected, and parses its JSON text. */
  const call = async (name: string, args: Record<string, unknown> = {}, error = false): Promise<unknown> => {
    const { result } = decodeResult(await rpc("tools/call", { name, arguments: args }))
    expect(result.isError ?? false, result.content[0].text).toBe(error)
    const text = result.content[0].text
    return error ? text : JSON.parse(text)
  }
  return { hello, post, rpc, call, dispose }
}
