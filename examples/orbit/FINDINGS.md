# What Orbit revealed

Orbit exercises the public APIs. Each finding describes the change, how to reproduce it, and the limits of the available evidence.

## 1. Initial delivery of deferred resources

**Fixed in core and DevTools.** In an earlier run of [Fast frequency](http://localhost:5180/streaming?mode=reverse&run=3), the server finished computing Frequency at 275 ms and discarded the result because of `no-store`. The client waited for the document to finish at 1,732 ms, started its GET at 1,739 ms, and displayed the result at 2,013 ms. The trace reported `released` and counted a failure even though the request succeeded.

The [comparison](test/streaming.browser.mjs) keeps delays fixed at 1,650, 940, and 260 ms for Inclination, Temperature, and Frequency. It checks server work, patches in the original HTML, requests, the DOM, the UI, and the DevTools journal via MCP. [Resource definitions](src/timing/resources.ts) determine whether a read starts on the server and how the result reaches the browser. The [view](src/streaming.ts) always declares regions in the same order.

| Frequency policy | SSR + HTTP reads | Late delivery | First DOM result |
| --- | --- | --- | ---: |
| [Default no-store](http://localhost:5180/streaming?mode=reverse&run=3) | 1 + 1 | Omission with no data or patch | 920 ms |
| [Deliver once](http://localhost:5180/streaming?mode=once&run=3) | 1 + 0 | Patch and data for this visit | 271 ms |
| [Client only](http://localhost:5180/streaming?mode=client&run=3) | 0 + 1 | No reservation or patch | 966 ms |
| [Eight seconds of freshness](http://localhost:5180/streaming?mode=cacheable&run=3) | 1 + 0 | Patch and fresh data | 306 ms |
| [Zero freshness](http://localhost:5180/streaming?mode=zero&run=3) | 1 + 1 | Patch with data already stale at hydration | 273 ms |

These local samples used Chromium with Vite in development mode. Tests check results and relative order. The DOM mark records the first observed result and does not measure paint. The server and browser clocks start at different times. Client module startup affects when the GET begins.

### Choose a delivery policy

- **`Route.query(Spectrum, args)`** is equivalent to `Route.query(Spectrum, args, { delivery: "auto" })`. Cacheable data follows the usual path. When a response specifies `no-store`, the [server](../../packages/adeptus/src/server/document/LateRead.ts) sends the reason without exposing the value. The [client](../../packages/adeptus/src/core/router/firstscreen/LateReservation.ts) releases only that key. In the sample, MCP reported `omitted`, `reason: "no-store"`, and `serverMillis: 263`. The browser started the GET at 645 ms and finished receiving the document at 1,662 ms. This path still costs two reads. When Frequency is the slowest sensor, as in [Slow network](http://localhost:5180/streaming?mode=slow), the first read still delays the end of the document.
- **`Route.query(Spectrum, args, { delivery: "hydrate-no-store" })`** allows a successful `no-store` result into the private document. Every encoded field is visible in the HTML. Each SSR reader of the key must opt in, and the `Schema.Redacted` restriction still applies. MCP shows `arrived`, `once: true`, and `ResourceReadRecorded(stream, success, storable=false)`. The [consumption](../../packages/adeptus/test/late-once.test.ts) and [remount](../../packages/adeptus/test/late-once.web.test.ts) tests cover two readers, invalidation, a newer write, sessions, cancellation, history, and a second router. Returning to the page triggers another read.
- **`Route.query(Spectrum, args, { delivery: "client" })`** leaves the region pending and skips the SSR read. Use it when the data must stay out of the HTML or requires a browser dependency. The server layer needs no service for this read. The [server tests](../../packages/adeptus/test/late-policy.test.ts) check the rendered document, mixed permissions, and encoding errors.

### Freshness and observability

Two reads can be correct. When the client module loaded late, both Deliver once and Zero freshness displayed the result at 274 ms. Only Zero freshness made another GET at 2,400 ms because `max-age=0, must-revalidate` already required revalidation. The [freshness check](../../packages/adeptus/src/core/router/resources/Resources.ts) and invalidation both remain available.

[Random](http://localhost:5180/streaming?mode=random&run=3) lets you reproduce a distribution of delays. Placement in the view does not determine delivery order.

In DevTools, `get_trace` lets you compare a reservation with the subsequent read. `millis` measures the client wait and `serverMillis` measures the SSR read. These intervals can overlap. A deliberate `no-store` omission is neutral. Encoding errors and disconnections without a response remain visible. Orbit adds independent markers for HTML and DOM arrival.

### Compose `ui.stream` regions

The [renderer](../../packages/adeptus/src/renderer/template/Describe.ts#L106) protects the destination of each patch. The test uses [real templates and controlled states](src/regions/index.ts) alongside [controls mounted in the browser](test/regions.browser.mjs). The active route mounts only valid alternatives.

- **Nested regions.** [Nested](src/regions/nested.ts) accepts the initial `Loading` render. Both the late writer and a render with the parent ready return `NestedRegion` regardless of when the second resource arrives. A parent patch could erase the child’s destination. [Sibling regions](src/regions/siblings.ts) work for independent queries. This test leaves open the case where the child query depends on the parent response. Supporting it requires child identity and cancellation, plus a test proving an early response can never be lost.
- **Local state.** [Creating the region inside a stateful component](src/regions/owned.ts) returns `RegionInComponent` on the first render. [Creating it in the page and passing it as a slot](src/regions/projected.ts) preserves the counter as data arrives in Chromium and WebKit. Document this pattern before expanding the API. A component that decides when to create or remove its own region remains an open case.
- **Group reveal.** The [group](src/regions/grouped.ts) uses [CSS](src/regions/grouped.css) to hide two siblings while either is pending. The browser already has the first result in the DOM. If Temperature fails, the error appears alongside the other result. A comparison with mounting and unmounting a fragment remains open. Measure hidden child work and subscriptions, state retention, and remount cost. Atomic delivery or version consistency would require a separate contract.

## 2. SSE and WebSocket activity

**Fixed for instrumented adapters.** Before this change, Chromium observed four SSE messages and one WebSocket message on a visit where the journal identified neither transport. The [DevTools observer](../../packages/adeptus-devtools/src/Transport.ts) now emits `TransportRecorded`. Core defines the [event contract](../../packages/adeptus/src/core/journal/Event.ts). The browser still uses native `EventSource` and `WebSocket`.

### Read the trace

1. Open [Operations](http://localhost:5180/operations) in development. Enable `live` in Timeline and search for `transport=sse` or `transport=websocket`. Each channel has its own scale. The header totals messages across retained intervals. The `live` count includes open, activity, gap, and close records.
2. Navigate to Streaming and back. The [orbit-shell mount](src/shell.ts) declares both channels in one `Transport.observe` call. They share that call’s `scopeId` and each gets its own `channelId`. The DevTools layer assigns the IDs. The Effect scope closes the channels on unmount. Reconnecting changes the attempt. A fresh mount gets new IDs. Time between messages stays outside navigation durations.
3. Pause SSE for about 14 seconds. During the pause, simulate a WebSocket disconnect, then resume SSE. Search for `phase=gap` to see the missing range and `attempt=2` to see recovery. A sequence gap identifies missing samples when the next message arrives. Navigation state is independent.

The [adapter](src/live/transport.ts) reports the start, open, and close of each attempt. The [consumer](src/live/index.ts) counts accepted messages after applying their changes, discards SSE duplicates, and reports known gaps. The observer groups activity for one second from the first message and flushes the rest on close. Events exclude the note, URL, and samples. Intervals let you correlate activity with a mount. They cannot attribute a DOM patch to a specific message.

### Evidence

In one [MCP test](test/mcp.mjs) run, Chromium counted 17 SSE messages and two WebSocket messages. `get_trace` recorded 17 and two accepted messages across four and two intervals respectively. SSE replay recovered 12 messages and two sequence numbers remained missing. Totals depend on pause timing. The test checks the range against the UI counters, allows frames in flight at close, and tests automatic EventSource reconnection separately. The [lifecycle tests](../../packages/adeptus-devtools/test/transport-observer.test.ts) cover bursts, timers, unmounting, and two channels using the same protocol.

## 3. A query key can reset local components

**Fixed in core, DevTools, and the example.** A keyed row keeps its state within the screen that mounted it. When the page loader key changes, the router creates another screen. [Monitor](src/routes.ts#L10) keeps the fleet query stable and changes only the passes resource for each satellite. This preserves the camera and starred rows across satellite selections.

In Timeline, select the `Screen` row to compare routes, page keys, and IDs. The [identity policy](../../packages/adeptus/src/core/router/screen/Identity.ts) identifies the condition that determined the outcome. A stable query can preserve state when search parameters change and the route, path, and layouts stay compatible. A page guard requires a new scope. The router emits `ScreenIdentityRecorded` at publication with `seq: 0`. WebMCP and headless use the same aliases for both keys as they do for cache events.

| [MCP test](test/mcp.mjs) navigation | Reason | Observed effect |
| --- | --- | --- |
| [Terra](http://localhost:5180/?sat=terra) → Aura | `reused` | The same canvas stays connected. |
| Monitor → Streaming | `route-changed` | The canvas unmounts even though both routes read `Mission`. |
| Streaming failure → reverse order | `reused` | The screen stays mounted while sensor reads change. |

The [variable key test](../../packages/adeptus/test/screen-identity.test.ts) changes the page query and reports `key-changed`. It also covers guards, layouts, and the transition from `Loading` to `Ready`.

**Race condition fixed.** [Two overlapping navigations](../../packages/adeptus/test/screen-identity-race.test.ts) could publish IDs `2 → 3 → 2` even after screen 2’s work was interrupted. The [commit](../../packages/adeptus/src/core/router/navigation/Commits.ts) assigns identity and binds resources when it wins the render turn. History uses the published result to determine scrolling. A navigation superseded before publication leaves no identity sample.

## 4. Each Monitor instance owns its controls and globe

**Fixed in the DOM adapter, UI connector, and Orbit.** The layout used to create controls and the map used a `WeakMap` to associate each canvas with its scene. The layout now keeps [OrbitLive](src/routes.ts), which maintains connections across page changes. [Telemetry](src/telemetry.ts) and [Map](src/map.ts) initialize the metric and orbit paths in local state. Each control has a stable DOM ID for SSR and hydration. The connector starts its observers when `Root` mounts and releases them when it detaches.

[Page.elementResource](../../packages/adeptus/src/dom/ElementResource.ts) uses the `Page.ref` scope. The map loads the scene when the canvas mounts. If another render arrives while loading, `bind` applies the latest committed values. A sibling button can zoom through `use`. Commands sent before the scene exists or after removal are discarded. The server can render HTML without the browser service.

[Two panels sharing OrbitLive](test/monitor.web.test.ts) retain independent selections and scenes. The [adapter tests](../../packages/adeptus/test/element-resource.web.test.ts) cover keyed reordering, unmounting during acquisition, cleanup, and SSR. In [Chromium and WebKit](test/browser.mjs), switching satellites preserves the canvas, metric, and orbit paths. Visiting Operations and returning restores the default controls while retaining the layout’s connection indicator.

## 5. An application 200 can hide an origin 304

**Fixed for observable responses.** DevTools separates the query outcome, the status Fetch received, and what the origin could confirm. In the journal, `source=network` means the query producer ran. The panel calls it `query producer` because that work may be local. The [HTTP adapter](../../packages/adeptus/src/core/inspector/FetchStatus.ts) attaches `fetchStatus` to a loader or resource that made one instrumented request. It omits the field when there was no response, the attempt made several requests, or another query owned the request.

The store assigns a distinct [LoadAttempt](../../packages/adeptus/src/core/store/LoadAttempt.ts) to each producer run. This distinguishes nested queries and retries of the same key, even when they share a cancellation signal.

In [HTTP cache](src/cache/README.md), [each read](src/cache/client.ts) asks the server for its own attempt record. A late revalidation could previously be mistaken for the next read. The [evidence logic](src/cache/evidence.ts) separates the delivered body from the origin status. Missing records leave status at `null`. Reuse requires a marker from an earlier body, a matching 304, or an explicit proxy decision.

The [MCP test in Chromium and WebKit](test/cache.browser.mjs) confirmed these results with caching enabled.

| Case | Fetch | Observed origin | Body |
| --- | --- | --- | --- |
| Browser, no-cache | 200 | 304 | Reused |
| Browser, fresh public response | 200 | Unobserved | Reused |
| Browser, no-store | 200 | 200 | New |
| Proxy, stale-if-error during failure | 200 | 503 | Reused |

Navigate from Monitor to [Streaming with a failure](http://localhost:5180/streaming?mode=fault) to see Temperature return 503 and the other sensors return 200. The [MCP test](test/mcp.mjs) also checks recovery and verifies that the client assigns no Fetch status to data from the SSR stream. [Query freshness](../../packages/adeptus/src/server/http/QueryResponse.ts) remains independent of the outer HTTP header.

## 6. Explicitly disabling hydration in CSR triggered a false alert

**Fixed in the web adapter.** With `hydrate: false`, the client used to emit `HydrationDecided` with `reason: "no-payload"` and DevTools counted a failure. [WebRouter](../../packages/adeptus/src/web/WebRouter.ts#L222) now uses the same decision to look for the payload and to record hydration.

The [test matrix](../../packages/adeptus/test/router-timing.web.test.ts#L89) checks both an omitted option and `false`, which skip hydration. When hydration is requested, a missing payload or a different session still triggers the corresponding diagnostic. [Orbit](src/entry.client.ts#L11) passes the boolean explicitly. The [comparison](test/render.mjs) verified through MCP in Chromium that CSR produces no alert or hydration decisions and SSR still adopts the document.
