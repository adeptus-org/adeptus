---
name: adeptus-verify
description: Verify Adeptus apps with TypeScript, memory navigation, TestClock, the Vite runtime MCP, Chaos Lab and Vitest replay.
---

## Deterministic checks

Run the app's local tsc --noEmit and test command. Start from the delayed navigation test in node_modules/@adeptus/core/AGENTS.md. Use an absolute layerMemory URL, Renderer.headless, Store.none and Session.anonymous plus application services. Use Store.ports(Cache.memory) with a namespace import from @adeptus/core/cache for reuse tests. Fork delayed navigation, inspect router.state before advancing TestClock, join and assert screen, href and data. Cover supersession and a typed failure.

## Live checks

Use a dedicated development tab on a trusted local host. Register devtoolsBridge() from @adeptus/devtools/vite before routerPlugin(). Pass Devtools.layer({ root: "#view", bridge: import.meta.hot }) from @adeptus/devtools to start in dev only. Restart after plugin changes. WebMCP alone exposes read tools only.

Vite prints the MCP URL (`➜  MCP: http://localhost:5173/__adeptus/mcp`). It is a Streamable HTTP MCP server that only answers loopback: connect with `claude mcp add --transport http adeptus <url>` or any MCP client. Start with list_tabs. Each result is one JSON text block; result.isError carries the reason. Pass the selected tabId in subsequent arguments. Use tools/list to inspect schemas.

1. Hard reload an SSR URL. Inspect get_hydration_report for HydrationDecided.adopted, reason and LateEntrySettled outcomes. Missing observations are inconclusive.
2. Call navigate with a path. It waits for that navigation to end and returns its outcome, screen and duration. Call wait_for_idle before asserting on late resources; get_snapshot asks the tab for a fresh snapshot with pending and origin. Compare get_bottleneck to that navigation. Read get_trace with view: "summary" first, then filter by navigation or tags, and use get_chain with operationId and origin before attributing sequential waits. Check get_console for errors and get_dom for what the page shows. Note truncated coverage.
3. In a fresh tab with no existing rules or holds, call set_chaos_rule with match set to a route id and delayMillis set to 800. Navigate to an uncached key. Verify pending UI and recovery, then repeat with fail on a separate run. Check actual load timing because cache hits can bypass chaos. Always clear_chaos_rules in cleanup and release_all_held if testing hold. Verify cleanup via get_snapshot.
4. Export the failing recording from the inspector. Replay.toVitest(recording) from @adeptus/core takes a decoded Replay.Recording and by default imports `app` from ../src/app, for a test saved in test/. Pass { appImport, appExport, routes } for another layout. Inspect recorded fields for secrets, adapt fixture services and assert the desired behavior. Run the generated test before and after the fix. Report live observations separately from replay results.
