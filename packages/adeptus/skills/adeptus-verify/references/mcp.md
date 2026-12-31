# Inspect a running app through the DevTools MCP

`adeptus({ devtools: true })` in `vite.config.ts` serves an MCP endpoint at `POST /__adeptus/mcp` on the Vite dev server. It needs `@adeptus/devtools` in `devDependencies` and its peer `@adeptus/ui`. Production builds omit the inspector. The `app`, `spa` and `cloudflare` starters install UI in `dependencies` and register the endpoint in `.mcp.json`:

```json
{ "mcpServers": { "adeptus": { "type": "http", "url": "http://localhost:5173/__adeptus/mcp" } } }
```

Vite prints the URL (`➜  MCP: http://localhost:5173/__adeptus/mcp`); use that port. It is a Streamable HTTP MCP server that only answers loopback requests from the dev server's own origin: connect with `claude mcp add --transport http adeptus <url>` or any MCP client. Each tool result is one JSON text block, and `result.isError` carries the reason. `tools/list` describes each tool's arguments.

## Loop

1. Open the app in a browser tab on a trusted local host. `list_tabs` returns the connected tabs. A single tab is selected automatically; otherwise pass `tabId` in every call.
2. Hard reload a server-rendered URL. `get_hydration_report` shows whether the client accepted the server's payload for this session (`HydrationDecided.adopted` and its `reason`). Whether it kept the HTML is in `get_trace`: the first `dom-patch` has the `plan` "adopt", or "mount" when it drew the page anew. A "keep" before it means that the server's answer had expired: its page stayed on screen while the query was read again. Missing observations are inconclusive.
3. Call `navigate` with a same-origin path in `href`, for example `{ "href": "/orders" }`. It waits for that navigation to end and returns its outcome, screen and duration. Call `wait_for_idle` before asserting on late resources; `get_snapshot` asks the tab for a fresh snapshot with the pending navigation and its origin.
4. `get_bottleneck` measures the latest completed navigation. Read `get_trace` with `view: "summary"` first, then filter it; `get_chain` (with `operationId` and `origin`) shows causal links before you attribute a sequential wait. `get_console` lists errors and `get_dom` the page's accessible outline. Note truncated coverage, and pass the returned `cursor` to the next `get_trace`.
5. In a fresh tab, `set_chaos_rule` with `match` set to a route ID and `delayMillis: 800` checks the pending UI: open the page, then read `get_console`. While the delay runs, DevTools warns `Adeptus: opening /orders is taking a while and nothing on screen shows it` once per address if the page gives no sign of the load. The warning is in the browser console, in the terminal of `vp dev` and in `get_console`. `navigate` opens the page from code, which marks no link: click the link in the tab to check its own style. Repeat with `fail` on a separate run to check the error placement. Cache hits can bypass chaos, so navigate to an uncached key.
6. Always call `clear_chaos_rules`, and `release_all_held` if you used `hold`. Confirm the cleanup with `get_snapshot`.
7. `export_vitest` turns the recording into a Vitest file: save it under `test/` and run it before and after the fix.
