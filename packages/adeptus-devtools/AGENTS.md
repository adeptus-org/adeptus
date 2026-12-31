# @adeptus/devtools

The inspector panel, the Vite bridge and the MCP server of a running Adeptus app. Read `node_modules/@adeptus/core/AGENTS.md` first for pages, routes, data and navigation. `node_modules/@adeptus/core/skills/adeptus-verify/SKILL.md` describes a full verification loop.

## Public imports

- `@adeptus/devtools`: Devtools, Http, Transport, BridgeProtocol, ChannelProtocol
- `@adeptus/devtools/vite`: devtoolsBridge, attachDevtoolsBridge, createBridgeStore
- `@adeptus/devtools/headless`: the headless sender

## Enable the panel and the MCP server

Install `@adeptus/devtools` for development and its peer `@adeptus/ui` as a regular dependency. With the generated client, `devtools: true` loads the panel in development and serves the MCP endpoint on the Vite dev server. Production builds leave both out.

```ts
import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig({ plugins: [adeptus({ devtools: true })] })
```

Vite prints the endpoint (`➜  MCP: http://localhost:5173/__adeptus/mcp`): a Streamable HTTP MCP server that only answers loopback requests from the dev server's own origin. Connect with `claude mcp add --transport http adeptus <url>`, or register it in `.mcp.json`:

```json
{ "mcpServers": { "adeptus": { "type": "http", "url": "http://localhost:5173/__adeptus/mcp" } } }
```

`Devtools.layer` only starts in a secure browser context (HTTPS or localhost). On a LAN address over HTTP the app mounts without the inspector. Look for `Adeptus DevTools disabled` in the browser console with Info messages visible: Effect's default logger prints `WARN` through `console.log`. To disable the generated client integration and Vite bridge for the entire dev server, set `devtools: false` and restart Vite.

A saved repro pack withholds fields and query parameters named like tokens, keys, sessions, cookies, passwords or emails. Add the app's own names with `Devtools.layer({ redact: [/^ssn$/i] })`.

Keep the dev server on a trusted loopback host. The bridge can navigate tabs and inject failures. For a custom client, pass `Devtools.layer({ root: "#view", bridge: import.meta.hot })` to `start` in development. For a custom SSR server, install `devtoolsBridge()` before `routerPlugin()` in the Vite plugins. Restart Vite after changing its plugins.

## Inspect a running app through MCP

1. `list_tabs` returns the connected tabs. A single tab is selected automatically; otherwise pass its `tabId` in every later call. An app tab must be open in a browser.
2. After a hard reload of a server-rendered URL, `get_hydration_report` says whether the client accepted the server's payload. In `get_trace`, the first `dom-patch` has the `plan` "adopt" when it kept the server's HTML, and "mount" when it drew the page anew.
3. Call `navigate` with a same-origin path in `href`, for example `{ "href": "/orders" }`. It waits for navigation to end and returns its outcome, screen and duration. `wait_for_idle` waits for late resources; `get_snapshot` asks the tab for a fresh snapshot with the pending navigation and its origin.
4. `get_bottleneck` measures the latest completed navigation. Read `get_trace` with `view: "summary"` first, then filter by navigation, tags, route or origin; `get_chain` shows causal links. `get_console` lists errors and `get_dom` an accessible outline of the page.
5. In a dedicated tab, `set_chaos_rule` with `match` set to a route id and `delayMillis` or `fail` checks pending and error screens. With a delay, `get_console` then says whether nothing on screen showed the load. Always call `clear_chaos_rules` and `release_all_held` afterwards.
6. `invalidate` with `keys` reloads the matching data on screen. `back`, `forward` and `reload` drive the tab's history.
7. Save the source returned by `export_vitest` under `test/`. Review captured data, supply synthetic form fields and run typecheck and Vitest before and after a fix. Record from page load so the initial cache fixtures are available. For routes requiring services, export a `replayLayer()` factory alongside `app` that returns a test Layer. Guards and actions execute application code. Keep their dependencies offline. Use browser tests for hydration, streams and rendering.

## Record an observed HTTP revalidation

```ts
import { Http } from "@adeptus/devtools"
import { Effect } from "effect"

export const record = Effect.fn("record")(function* (originStatus: 304 | null) {
  // Pass 304 only with a correlated origin receipt.
  yield* Http.record({
    route: "catalog",
    cacheLayer: "browser",
    fetchStatus: 200,
    originStatus,
    representation: originStatus === 304 ? "reused" : "unobserved",
  })
})
```

## Track a sequenced feed in its owning scope

```ts
import { Transport } from "@adeptus/devtools"
import { Effect } from "effect"

export const observe = Effect.gen(function* () {
  const { feed } = yield* Transport.observe("dashboard", { feed: "sse" })
  feed.connecting()
  return {
    onOpen: () => feed.open(),
    onAccepted: (sequence: number) => feed.sequenced({ sequence }),
    onDisconnect: () => feed.closed(),
    onRetry: () => feed.connecting(),
  }
})
```

Keep the same observer across retries within one mount.
