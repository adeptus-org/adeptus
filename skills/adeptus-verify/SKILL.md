---
name: adeptus-verify
description: Verify Adeptus apps with TypeScript, memory navigation, TestClock, the Vite runtime MCP, Chaos Lab and Vitest replay.
---

## Deterministic checks

Run the app's local tsc --noEmit and test command. Start from the delayed navigation test in node_modules/@adeptus/core/AGENTS.md. Use an absolute layerMemory URL, Renderer.headless, Store.none and Session.anonymous plus application services. Use Store.ports(Cache.memory) with a namespace import from @adeptus/core/cache for reuse tests. Fork delayed navigation, inspect router.state before advancing TestClock, join and assert screen, href and data. Cover supersession and a typed failure.

## Live checks

Use a dedicated development tab on a trusted local host. Register devtoolsBridge() from @adeptus/devtools/vite before routerPlugin(). Pass Devtools.layer({ root: "#view", bridge: import.meta.hot }) from @adeptus/devtools to start in dev only. Restart after plugin changes. WebMCP alone exposes read tools only.

POST JSON-RPC to /__adeptus/mcp on that origin with Content-Type application/json. Start with this body.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_tabs","arguments":{}}}
```

Parse result.content[0].text as JSON. Check error and result.isError. Pass the selected tabId in subsequent arguments. Use tools/list to inspect schemas.

1. Hard reload an SSR URL. Inspect get_hydration_report for HydrationDecided.adopted, reason and LateEntrySettled outcomes. Missing observations are inconclusive.
2. Call navigate with href. A dispatched response only acknowledges transport. Poll get_snapshot until the expected href and screen settle with a bounded timeout. Compare get_bottleneck to that navigation. Inspect get_trace spans and get_chain with operationId and origin before attributing sequential waits. Note truncated coverage.
3. In a fresh tab with no existing rules or holds, call set_chaos_rule with match set to a route id and delayMillis set to 800. Navigate to an uncached key. Verify pending UI and recovery, then repeat with fail on a separate run. Check actual load timing because cache hits can bypass chaos. Always clear_chaos_rules in cleanup and release_all_held if testing hold. Verify cleanup via get_snapshot.
4. Export the failing recording from the inspector. Replay.toVitest(recording) from @adeptus/core takes a decoded Replay.Recording and by default imports `app` from ../src/app, for a test saved in test/. Pass { appImport, appExport, routes } for another layout. Inspect recorded fields for secrets, adapt fixture services and assert the desired behavior. Run the generated test before and after the fix. Report live observations separately from replay results.
