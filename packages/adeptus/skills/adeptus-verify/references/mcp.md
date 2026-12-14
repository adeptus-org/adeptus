# Inspect a running app through the DevTools MCP

`adeptus({ devtools: true })` in `vite.config.ts` serves an MCP endpoint at `POST /__adeptus/mcp` on the Vite dev server. It needs `@adeptus/devtools` and `@adeptus/ui` as development dependencies. Production builds leave it out. Projects created with `create-adeptus` already have both and register the endpoint in `.mcp.json`:

```json
{ "mcpServers": { "adeptus": { "type": "http", "url": "http://localhost:5173/__adeptus/mcp" } } }
```

Change the port if Vite prints another one. Without an MCP client, POST JSON-RPC with `Content-Type: application/json`:

```sh
curl -s http://localhost:5173/__adeptus/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_tabs","arguments":{}}}'
```

Parse `result.content[0].text` as JSON. Check `error` and `result.isError`. `tools/list` describes each tool's arguments.

## Loop

1. Open the app in a browser tab on a trusted local host. `list_tabs` returns the connected tabs. A single tab is selected automatically; otherwise pass `tabId` in every call.
2. Hard reload a server-rendered URL. `get_hydration_report` shows whether the client adopted the server HTML (`HydrationDecided.adopted` and its `reason`). Missing observations are inconclusive.
3. Call `navigate` with `href`. A `dispatched` answer only acknowledges transport. Poll `get_snapshot` with a bounded timeout until the expected href and screen settle.
4. `get_bottleneck` measures the latest completed navigation. `get_trace` and `get_chain` (with `operationId` and `origin`) show its spans and causal links before you attribute a sequential wait. Note truncated coverage, and pass the returned `cursor` to the next `get_trace`.
5. In a fresh tab, `set_chaos_rule` with `match` set to a route ID and `delayMillis: 800` checks the pending UI. Repeat with `fail` on a separate run to check the error placement. Cache hits can bypass chaos, so navigate to an uncached key.
6. Always call `clear_chaos_rules`, and `release_all_held` if you used `hold`. Confirm the cleanup with `get_snapshot`.
7. Export a failing recording from the inspector and turn it into a test with `Replay.toVitest`.
