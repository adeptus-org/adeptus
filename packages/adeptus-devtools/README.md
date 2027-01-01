# Adeptus DevTools

This package owns the docked inspector, pop-out, picker, redraw overlay, browser channel, Vite bridge, MCP tools and headless sender. The router exposes the journal, inspection hooks, replay and trace analysis. Applications can omit the DevTools layer and plugin independently.

## Add the panel

If the closed launcher covers an app control, drag it to another corner or focus it and press an arrow key. DevTools remembers the corner across reloads. Resetting the layout returns it to the bottom right.

On a private loopback Vite server, `adeptus({ devtools: { queries: true } })` adds timings for browser reads of registered `Query.endpoint` paths. Call `get_trace` with `origin: "server"`. Match the operation ID to the client loader. The static path and stage identify each measurement. The total includes authorization, argument validation, the handler and encoding. Stage positions are relative to browser receipt, not synchronized clocks. No arguments, results or error messages travel in the timing header. `devtools: true` alone leaves this off.

Install `@adeptus/devtools` for development and its peer `@adeptus/ui` as a regular dependency, at the same version as `@adeptus/core`. Its other peers are `effect@~4.2.0` and, for the Vite bridge, Vite 8. The `app`, `cloudflare` and `spa` starters of `create-adeptus` already install both and enable the panel.

```sh
npm install @adeptus/ui@0.11.0
npm install -D @adeptus/devtools@0.11.0
```

With the generated client, enable `adeptus({ devtools: true })` in Vite. For a custom client, use the layer below.

`Devtools.layer` checks the browser's `isSecureContext`. On plain HTTP at a LAN address, the app mounts without DevTools and logs a warning. Use HTTPS or localhost for the panel. To disable the generated integration and Vite bridge for all clients, set `devtools: false` or wire your own environment variable in `vite.config.ts`, for example `adeptus({ devtools: process.env.ADEPTUS_DEVTOOLS !== "0" })`. Restart Vite after changing it.

For a custom entry, also gate or omit `Devtools.layer` in `src/entry.client.ts` and any separately registered `devtoolsBridge()` in your Vite config.

Transport schemas are available through `BridgeProtocol` and `ChannelProtocol` from this package. The framework keeps `Inspector.RegionOverrideMode` for the renderer.

```ts
import { Devtools } from "@adeptus/devtools"
import { start } from "@adeptus/core/web"

const mounted = start(app, {
  root: "#view",
  devtools: import.meta.env.DEV ? Devtools.layer({ root: "#view", bridge: import.meta.hot }) : undefined,
})
```

For a custom SSR server, import `devtoolsBridge`, `attachDevtoolsBridge` and `createBridgeStore` from `@adeptus/devtools/vite`. Install the bridge before the SSR handler for the pop-out, command endpoints and MCP.

```ts
import { defineConfig } from "vite-plus"
import { routerPlugin } from "@adeptus/core/vite"
import { devtoolsBridge } from "@adeptus/devtools/vite"

export default defineConfig({ plugins: [devtoolsBridge(), routerPlugin()] })
```

Restart a running Vite process after changing its plugin graph. Keep it on a trusted development host. The Vite API exposes the live journal and can navigate a tab, run simulations and invalidate data.

## Follow a form submission

Server timing is off by default. To enable it alongside the generated panel, set `adeptus({ devtools: { actions: true } })` in `vite.config.ts` and restart Vite. Submit a form with JavaScript enabled on the local Node dev server. Only enhanced POST requests on loopback can receive the timing header. Preview, Workers and custom hosts omit it. A `src/entry.server.ts` of your own passes `actionTimings: import.meta.env.DEV` to `createServerEntry`.

In **Timeline**, select the action marked **Server**. The row measures the browser's entire submission. **Server timing** shows how much time the server spent on each recorded phase, relative to the start of its own request. Overlapping bars can represent work inside the handler. Use **Isolate chain** to follow the submission through optimistic updates and any linked refreshes. In `get_trace` and `get_chain`, look for `server` on the final `ActionRun`.

Database calls are opt-in. Wrap an Effect in the handler to time it, then search the timeline for `phase=database`.

```ts
import { ServerActions } from "@adeptus/core/server"

const save = ServerActions.measure("database", saveName(input.name))
```

The optional categories are `database`, `service` and `external`. The timing header contains only fixed phase names and numbers, up to 32 measurements and 4 KiB. No trace lookup endpoint or shared identifier is needed. A browser extension or same-origin script can see the timings. Even a duration can reveal which branch ran.

Keep Vite on a private loopback address. Use test data and avoid tunnels or shared proxies. The DevTools HTTP bridge and MCP only answer direct loopback requests. This check does not authenticate local processes. The inspector can still show URLs, loader results and application state, including values your app copies from a form. The bridge can also issue commands. Always authorize writes on the server.

### Replaying a browser session

Generated tests replay explicit invalidations from live feeds at their recorded times. Keep the feed offline during replay. The store expands tags and query families again, and actions produce their own invalidations. Older recordings without the original names use the recorded affected keys.

Record from page load, let navigation settle, then save the source returned by `export_vitest` under `test/`. Run typecheck and Vitest. The test restores the initial history operation and reusable cache entries with the route codecs. It compares client navigations, screen outcomes, route scopes, guards, loader and cache events, actions and optimistic updates before teardown. Use the full journal and a browser test for hydration, streams and DOM updates.

If your routes require application services, export a `replayLayer()` factory next to `app`. Return an Effect Layer with test implementations. The Weather example supplies offline query services. Actions and guards still run, so isolate their dependencies too. You can also point `appImport` at a test module that re-exports the app and provides this factory.

Review recorded data before sharing the test. An export can include encoded loader responses and cache values from the first screen. A missing initial navigation or missing fixture raises `IncompleteRecording`. Record again if the journal was truncated or the original export predates cache capture.

DevTools removes submitted fields before recording an action. To replay an exported Vitest test, replace each `"fieldsRedacted": true` in the recording with a `"fields"` object containing synthetic values.

## Inspect a recording

- **Screen** marks an actual publication. Select the row to compare screen IDs, routes and page query keys. Search for `reason=key-changed` to find state resets or `reason=reused` to see search changes that kept the screen. A dash means the route or page key was absent. WebMCP and headless runs use the same key aliases as the cache events.
- Select a span or event to highlight its causal chain. Select a step for its payload. Operation numbers are local to the displayed chain. Parents appear on the left and their child on the right. Hover over a step to see the full IDs. Multiple parents can contribute to one refresh.
- **Isolate chain** follows recorded links in both directions within a single origin and recording. It also works for samples with `seq: 0`. A submission starts with the pending `ActionRun`. Legacy recordings and adapters that discard links can leave steps unconnected.
- Choose a tag, phase, key or scalar event field in the inspector. **Hide** removes matching rows from view. **Mute** excludes future matches from this panel's recording and trace download. **Isolate** shows just the matches. Remove a rule above the timeline to stop applying it. Search also accepts `field=value`.
- Muting leaves the router journal, MCP reads, time travel and Vitest replay intact. A fresh history request reads the upstream journal again. A filtered recording can omit one end of a span.
- **Instances** captures mounted routes, Layer scopes, templates, components and streams when opened, when changing tabs and on **Refresh**. Branch counts aggregate the latest recorded load for each active route and key, and current stream states. Search reveals matching descendants and their ancestors.

## Distinguish query reuse from HTTP validation

`LoadJoined` marks a reader that joined a compatible load already in progress. The trace links that reader to the producer when both belong to the same journal. `CacheHit` means a retained answer was available.

A resource labeled **query producer** ran its query (`source=network` in the journal). A producer can compute locally. Even if it calls Fetch, the browser can satisfy the request from cache. For a single instrumented request, `LoaderEnded` and `ResourceReadRecorded` expose the status Fetch delivered. Fetch can present a 200 after the origin returned a 304.

If your adapter can correlate an origin response to this exact attempt, record both observations together. For example, [Orbit's HTTP lab](../../examples/orbit/src/cache/README.md) checks a per-attempt receipt separately from the response body.

```ts
import { Http } from "@adeptus/devtools"

const revalidated = Http.record({
  route: "cache",
  cacheLayer: "browser",
  fetchStatus: 200,
  originStatus: 304,
  representation: "reused",
})
```

Run the effect in the recording journal's context. `cacheLayer` is `browser` or `proxy`. Use `originStatus: null` without a matching observation. Report the body as `new`, `reused` or `unobserved` based on independent evidence. A missing origin response alone cannot establish reuse. The adapter supplies the correlation. DevTools neither intercepts global Fetch nor makes a second request.

Each `HttpReadRecorded` sample is a point in a separate HTTP group. It leaves the navigation clock and replay sequence untouched. Filter Timeline by `originStatus=304`, `fetchStatus=503` or `representation=reused`. The payload includes the route ID and these four fields alongside journal metadata. Keep URLs, request identifiers, validators and bodies out of the route ID.

## Observe an SSE or WebSocket channel

Call `Transport.observe` once per mount inside the Effect scope that owns the connections. Declare its channels together and keep the returned observers across retries. The adapter owns the socket and decides when a message has been accepted.

```ts
import { Transport } from "@adeptus/devtools"
import { Effect } from "effect"

const watch = Effect.gen(function* () {
  const { feed } = yield* Transport.observe("dashboard", { feed: "sse" })
  // The adapter calls these hooks at the corresponding lifecycle boundaries.
  feed.connecting()
  feed.open()
  feed.sequenced({ sequence: 41, replayed: false })
  feed.sequenced({ sequence: 44, replayed: true, missing: 2 })
  feed.closed()
})
```

For two channels, use `Transport.observe("dashboard", { feed: "sse", edits: "websocket" })`. Both share a mount ID. Call `edits.message()` for a WebSocket without sequence numbers. Supply `missing` only for a known gap immediately before the accepted sequence. DevTools records the inclusive missing range. A delay alone never implies loss. Each `connecting()` after a close starts a new attempt. Scope disposal flushes pending counts and ignores later callbacks.

Open **Connections** in the drawer or pop-out to inspect channels by route and mounted scope. Expand a channel and an attempt to inspect its opening time, activity windows, sequence gaps and close. The Live menu counts transport records, including lifecycle transitions. Select a channel and search `attempt=2` to compare the filtered message count with the channel total. Replayed messages are included in received messages. A dash means the measurement was unavailable. Partial history reports retained counts only.

In **Channel history**, select a navigation marker to see which channels were open and which windows had been reported by that commit. This snapshot leaves the running application alone. **Return to live** restores the latest records. **Open Navigation** shows the corresponding router trace. A selected transport event in Timeline also links directly to its channel. Use Up and Down to move between rows, Left and Right to collapse or expand branches, and Enter to inspect a row.

The **live** filter in Timeline shows `TransportRecorded` events. Search for `channelId=2`, `attempt=2` or `phase=gap`. Each channel has an independent clock and a count of accepted messages in retained windows. Only the opening latency draws a duration bar. Time spent waiting for messages stays outside navigation timing. Activity windows start with the first message, flush after one second or on close, and carry counts and optional sequence metadata. They contain no payload or link to a specific render.

The DevTools and headless layers include `Transport.layer`. With a standalone enabled journal, provide `Transport.layer` once around the entire recording. It owns the counters for `scopeId` (one per call) and `channelId` (one per returned observer). An absent layer or a disabled journal returns inert observers. [Orbit](../../examples/orbit/src/shell.ts) selects the named export `noopTransport` at mount time in production. This keeps the [adapter](../../examples/orbit/src/live/transport.ts) independent of the build mode and lets Vite drop the recorder and its timers.

## Inspect an element

Use **Pick** in the drawer or pop-out and select an element in your app. The ancestor tree keeps the original DOM selector at the top. Hover a row or use ↑ and ↓ to preview its bounds in the app. Click a row or press Enter or Space to select it and inspect its data. Escape hides the outline while keeping the selection. Turn **Highlight in app** back on or select a row to show it again. **Scroll into view** locates an offscreen selection without scrolling the app during previews.

A `state` badge marks a component with private local state. **Mount identity** shows its explicit key or logical position among siblings. The renderer consumes the key separately from props. The inspector shows the presence of local state and the values of subscriptions declared in `follows`. The private value of `ui.state.value` stays in the app.

## Loads that show nothing

When a page that waits for its data (`commit: "when-ready"`) is still loading after 200 ms and nothing on screen shows it, DevTools writes a warning, once per address:

> Adeptus: opening /orders is taking a while and nothing on screen shows it.

It is in the browser console, in `get_console` and in the terminal of `vp dev`. Style `[data-navigation="pending"]` on the link, or draw a line that follows `RouterStatus.navigation`, which also covers a navigation from code. The check looks for a CSS rule that applies because of the mark, on the link or elsewhere as with `body:has([data-navigation="pending"])`, and at whether anything visible changed since the press. Another change during the wait, such as a live feed, hides a silent load, and so does a rule that another one overrides, one with `:not([data-navigation])` or one in `@scope`. Stylesheets from another site cannot be read. The check runs 100 ms after `pendingAfter`, which is 100 ms by default. The time a guard takes comes before both. A navigation that commits at once (`commit: "immediate"`) shows its loading screen instead and is not checked. Back and a reload wait for the data on those pages too, so they are.

## MCP and WebMCP

With the bridge installed, Vite prints the endpoint under its own URLs, as in `➜  MCP:     http://localhost:5173/__adeptus/mcp`. It speaks Streamable HTTP. Add it to Claude Code with:

```sh
claude mcp add --transport http adeptus http://localhost:5173/__adeptus/mcp
```

Or in a project's `.mcp.json`: `{ "mcpServers": { "adeptus": { "type": "http", "url": "http://localhost:5173/__adeptus/mcp" } } }`.

The bridge and MCP only answer this machine: requests must arrive over loopback without proxy headers, name a loopback host such as `localhost`, and, from a browser, come from a page of the same dev server. Other machines and other origins get 403 even when Vite listens on `--host`.

Call `list_tabs` and supply a `tabId` if several tabs are attached. `get_snapshot` asks the tab for a fresh snapshot, including the `pending` navigation and the `origin` one. `navigate`, `back`, `forward` and `reload` wait until that navigation ends and return its outcome, screen and duration. Pass a path within the app to `navigate` as `{ "href": "/orders" }`. `wait_for_idle` waits until the journal is quiet and nothing is pending. `get_console` reads the page's uncaught errors, rejections and console errors and warnings. `get_dom` outlines the accessible structure under a selector, skipping `display: none` subtrees and controls with `visibility: hidden`. It omits form values. `export_vitest` writes a replay test for `test/`, against the `app` of `src/app.ts`.

`get_findings` runs the panel's Advisor checks on the selected tab's retained journal and a fresh snapshot. It includes dismissed cards. If the tab times out, `fresh: false` means the Advisor used the last available snapshot. Look up a finding's `targetSeq` and `targetOrigin` in `get_trace` when present.

`get_trace` returns the latest 50 events with spans that point at them by index. Filter it by `navigation`, `tags`, `route` or `origin`, or ask for `view: "summary"` for counts, navigations and failures. From an event, take its `operationId` and `origin` (default `client`) to call `get_chain`. An operation may have several observations. Use the returned cursor to page a trace, including unnumbered events.

`set_chaos_rule` targets loaders by default. Use `{ "target": "action", "match": "reply", "hold": true }` to pause router submissions before they run, including posts to bound server actions. `match` also matches substrings, so this holds `replyBeside` too. Native form posts bypass the router. Use `fail` or `delayMillis` to simulate failure or latency. Call `clear_chaos_rules` to stop new matches and `release_all_held` to resume paused calls.

For a native EventSource, use `const url = yield* Transport.eventSourceUrl(path)` inside the browser Effect before `new EventSource(url)`. Call it once per source with a root-relative path. Only the Vite bridge adds a temporary identifier. The app receives the original URL. Other streams and tabs keep running normally.

`get_snapshot` lists persistent SSE rules in `snapshot.rules` and paused connections in `snapshot.held` with `target: "sse"`. Each hold includes the rule's `match` pattern and `ruleId`. Clearing a rule leaves its existing holds visible until release or disconnect.

Use `set_chaos_rule` with `{ "target": "sse", "match": "/api/turns/:id/events", "drop": true, "failNextReconnect": 502 }` to disconnect open matches and reject each source's next native retry once. Omit `failNextReconnect` to observe normal reconnection. A failed HTTP handshake can stop native retries. To affect new connections instead, use `hold: true`, `delayMillis` (up to 60000) or `fail: "offline"` (HTTP 502). Clear and release as above. Match a pathname, a single segment with `:id`, or all paths with `*`.

Enable `Devtools.layer({ webMcp: true })` to register four document-scoped read-only tools in supporting browsers. These are `get_trace`, `get_chain`, `get_bottleneck` and `get_hydration_report`. Closing the layer releases registrations. Unsupported browsers keep the ordinary journal. The weather example accepts `VITE_ROUTER_WEBMCP=true` at development server startup.

## Capture SSR and Vitest

Set a private server-side token and opt into `devtoolsBridge({ headless: { token } })`. The weather example reads `ROUTER_DEVTOOLS_TOKEN`. Use the same token in the Node producer. Keep it out of client environment variables and URLs.

```ts
import { Effect } from "effect"
import * as Headless from "@adeptus/devtools/headless"

const options = {
  url: "http://localhost:5173",
  token,
  runId: "weather-ssr",
  origin: "server" as const,
  onError: (error: Headless.DeliveryError) => console.warn(error.message, error.dropped),
}
console.log(Headless.popoutUrl(options))
await Effect.runPromise(program.pipe(Effect.provide(Headless.layer(options))))
```

Supply the layer around the Effect that creates the router. The SSR handler observes the ambient journal even when the HTML carries no journal. Use a distinct run ID per concurrent producer. Names accept up to 96 letters, digits, underscores and hyphens. A new writer replaces a previous run of the same name. Use `GET /__adeptus/devtools/runs` to list runs or open `/__adeptus/devtools/popout?run=weather-ssr`.

Event production only queues events. Delivery is best effort, every 250 ms by default, with a final drain at scope close. Scope closure can wait for delivery, with a two-second timeout per request. The sender retains up to 512 pending events. The bridge retains up to 16 runs with 2,000 events each by default. The viewer reports dropped events and eviction.

WebMCP and headless runs omit form data, loader values, errors, private URLs and stacks. They replace cache keys and operation IDs with local aliases. Route, resource, query and intent names remain visible. Anyone with access to the dev server can read the reduced runs. The bearer token authorizes ingestion only.

## Verify from the workspace

Run `vp run qa:devtools` for Chromium or `ENGINE=webkit vp run qa:devtools` for WebKit. With Chrome installed, `WEBMCP=1 vp run qa:devtools` also exercises native tool discovery and execution in a temporary browser with experimental web platform features enabled. These checks use the weather demo's fallback data and real per-city endpoints.
