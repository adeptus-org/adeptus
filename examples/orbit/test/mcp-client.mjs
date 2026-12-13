import assert from "node:assert/strict"

export function toolsAt(base) {
  const endpoint = new URL("/__effect_router/mcp", base)
  let requestId = 0
  return async function call(name, args = {}) {
    const response = await fetch(endpoint, {
      signal: AbortSignal.timeout(5000),
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++requestId,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    })
    assert.ok(response.ok, `${name} HTTP ${response.status}. Start the dev server on ${base}`)
    const { result, error } = await response.json()
    assert.ok(!error, JSON.stringify(error))
    assert.ok(!result.isError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
}
