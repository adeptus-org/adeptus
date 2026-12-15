import assert from "node:assert/strict"

const protocolVersion = "2025-11-25"

/** The JSON-RPC messages of a response, sent as JSON or as server-sent events. */
async function messages(response) {
  const text = await response.text()
  if (text === "") return []
  if (!response.headers.get("content-type")?.includes("text/event-stream")) return [JSON.parse(text)]
  return text
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)))
}

/** Calls the DevTools MCP tools of a running dev server over one MCP session. */
export function toolsAt(base) {
  const endpoint = new URL("/__adeptus/mcp", base)
  let requestId = 0
  let session
  const post = (body) =>
    fetch(endpoint, {
      signal: AbortSignal.timeout(5000),
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(session !== undefined && { "mcp-session-id": session, "mcp-protocol-version": protocolVersion }),
      },
      body: JSON.stringify(body),
    })
  async function open() {
    const hello = await post({
      jsonrpc: "2.0",
      id: ++requestId,
      method: "initialize",
      params: { protocolVersion, capabilities: {}, clientInfo: { name: "orbit-test", version: "1" } },
    })
    assert.ok(hello.ok, `initialize HTTP ${hello.status}. Start the dev server on ${base}`)
    session = hello.headers.get("mcp-session-id") ?? undefined
    await messages(hello)
    await (await post({ jsonrpc: "2.0", method: "notifications/initialized" })).body?.cancel()
  }
  let opened
  return async function call(name, args = {}) {
    await (opened ??= open())
    const response = await post({
      jsonrpc: "2.0",
      id: ++requestId,
      method: "tools/call",
      params: { name, arguments: args },
    })
    assert.ok(response.ok, `${name} HTTP ${response.status}. Start the dev server on ${base}`)
    const [{ result, error }] = await messages(response)
    assert.ok(!error, JSON.stringify(error))
    assert.ok(!result.isError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
}
