# Orbit

Orbit is a six-satellite console built with the public APIs of Adeptus, Adeptus UI, and DevTools. It simulates orbits, signals, and ground stations. The HTML documents, HTTP requests, SSE stream, and WebSocket messages travel over a local network connection. You can run it without API keys or external services.

The telemetry stream is a route of the server entry ([`HttpApiSchema.StreamSse`](src/live/feed.ts) over one shared `Stream`), so it runs on any host that serves the entry, Node or a Worker. Only the operations WebSocket needs the Vite plugin in [`src/live/server.ts`](src/live/server.ts): an upgrade is not a request a server entry answers.

## Start the app

Install the workspace dependencies, then run these commands from the repository root in separate terminals to compare rendering modes.

```sh
npm run dev:orbit
npm run dev:orbit:csr
```

| Page       | SSR with hydration                                   | Client rendering                                     |
| ---------- | ---------------------------------------------------- | ---------------------------------------------------- |
| Monitor    | [5180](http://localhost:5180/)                       | [5181](http://localhost:5181/)                       |
| Operations | [5180](http://localhost:5180/operations)             | [5181](http://localhost:5181/operations)             |
| Streaming  | [5180](http://localhost:5180/streaming?mode=reverse) | [5181](http://localhost:5181/streaming?mode=reverse) |
| Regions    | [5180](http://localhost:5180/regions?example=nested) | [5181](http://localhost:5181/regions?example=nested) |
| HTTP cache | [5180](http://localhost:5180/cache)                  | [5181](http://localhost:5181/cache)                  |

Each process has its own in-memory logbook. To try collaboration, open two tabs **on the same port**. Every console connected to that instance can see the notes. The server keeps the last 16 edits until it restarts. Use sample data.

## Try the console

1. **Track component identity.** In Monitor, star Terra, sort by signal, rotate the globe, and choose another satellite. Go Back. The star should stay with Terra and the camera should keep its position. In DevTools, use **Pick** on Terra’s name. Look for `SatelliteRow`, the key `terra`, and `Local state`. In Timeline, select `Screen` to compare page keys. Switching satellites reports `reused`. Opening Streaming reports `route-changed` and unmounts the Monitor components, even though both routes read the same query. Change the metric and toggle orbit paths. Both settings persist across satellite selections. Visit Operations and return to Monitor to see the defaults on a fresh mount.
2. **Invalidate one resource.** Refresh **Upcoming passes**. The action invalidates passes for the selected satellite. Select the `passes` read in Timeline and choose **Isolate chain**. Find the action, invalidation, and `dom-patch` for that read. Clear the filter and refresh again. The second action should start another chain while telemetry continues. Mission data stays fresh for two minutes and each satellite’s passes for 30 seconds.
3. **Edit the shared note.** In Operations, start different edits in two tabs. Save in tab A. Tab B should show the new note and keep its draft. Saving in B should trigger a conflict. Load the latest version to resolve it. Pause WebSocket in B, edit in A, and resume B to check that it receives the current revision.
4. **Reconnect SSE.** Choose **Simulate disconnect** and watch the replay count. Pause for more than 12 seconds to exceed the replay window. The server replays up to 12 samples. The client counts gaps and uses the local generator to reconstruct missing history in the 60-sample chart. Reconstructed samples are excluded from the received count.
5. **Cancel a pending read.** Open Fast frequency directly, then compare it with an in-app navigation. Switch from Slow network to Partial failure while a read is pending. Only Temperature should fail. Reset the sensors and check that no late result appears from the previous navigation. **New run** changes every resource key. Visit another section and go Back to read the same keys again.
6. **Inspect HTTP caching.** Select No-cache and choose **Compare ×2**. Filter Timeline by `originStatus=304`. The second read should show `Fetch 200`, `Origin 304`, and `Body reused` in the HTTP group. Then try Stale-if-error on the proxy and trigger an origin failure. The [cache guide](src/cache/README.md) explains each experiment and what the lab can observe.

## Compare resource delivery

Open a URL on port 5180 or choose **Reload with SSR** after switching scenarios. Page links and **New run** use client navigation. On port 5181 every visit starts in the browser. The panel reports the observed mode. Compare the Frequency row across these five documents. Inspect each policy in the view or [resource definitions](src/timing/resources.ts). Omitting the third argument of `Route.query` is equivalent to passing `{ delivery: "auto" }`.

| Scenario                                                       | Frequency policy                               | What to expect on an SSR visit                                                                                         |
| -------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [Fast frequency](http://localhost:5180/streaming?mode=reverse) | `no-store` with `delivery: "auto"`             | The server finishes Frequency first. The omission signal releases the client read before the rest of the HTML arrives. |
| [Deliver once](http://localhost:5180/streaming?mode=once)      | `no-store` with `delivery: "hydrate-no-store"` | One read and an SSR patch. Visit another screen and go Back to see a new read.                                         |
| [Client only](http://localhost:5180/streaming?mode=client)     | `no-store` with `delivery: "client"`           | One browser request. Frequency has no SSR bar, reservation, or patch.                                                  |
| [Cached](http://localhost:5180/streaming?mode=cacheable)       | `max-age=8, must-revalidate`                   | The patch arrives first. One read suffices if the result is still fresh at hydration.                                  |
| [Zero freshness](http://localhost:5180/streaming?mode=zero)    | `max-age=0, must-revalidate`                   | The patch arrives. The client requests the stale resource again.                                                       |

The [scenario code](src/timing/delays.ts) sets the same delays of 1,650, 940, and 260 ms in all five cases. [Random](http://localhost:5180/streaming?mode=random&run=3) varies the delays with the `run` seed. Reopen the same URL to reproduce them. No scenario sorts the results. The [view](src/streaming.ts) declares all three regions in the same positions.

In **Delivery timeline**, open **How timing works**. SSR uses its own clock from the start of rendering. The browser measures requests, patches, the end of the HTML stream, and the first data or error in the DOM from the start of navigation. The panel aligns the clocks approximately. DOM marks do not measure paint. The SSR log holds up to 128 reports per process for two minutes. It records only sensor names, intervals, and outcomes. The auxiliary `/lab-api/trace/:id` request stays out of the count. The view filters the tab’s last 32 observed sensor requests by run and time.

## Test `ui.stream` composition

In **Test regions**, the [test harness](src/regions/index.ts) calls the public renderer with controlled states. Expand a stage to inspect its HTML or rejection reason. The late patch invokes the region writer with the first resource ready. The code panel reads the actual test files. The lower section uses the lab’s live sensors with their own keys. Changing the delay or choosing **New run** changes the key. Switching templates can reuse fresh results.

- Compare [Nested](http://localhost:5180/regions?example=nested), which creates a region in the `ready` branch, with [Siblings](http://localhost:5180/regions?example=siblings). Switch which sensor finishes first.
- [Stateful component](http://localhost:5180/regions?example=owned) tries to create a region inside the component. [Projected region](http://localhost:5180/regions?example=projected) receives a region created by the page. Choose **New run** and then **Increment** before Temperature arrives.
- [Group reveal](http://localhost:5180/regions?example=grouped) uses CSS to reveal two regions together. Try **Temperature fault** and verify that both the valid reading and the error appear.

The two rejected cases run only in the harness so navigation keeps working. Each live panel identifies the valid alternative it mounts.

## Three cache layers

- **Adeptus queries.** The [queries](src/data.ts) use `Cache.memory`. Inclination stays fresh for 60 seconds. Temperature gets eight seconds of freshness from the response and waits during revalidation. The Frequency policy depends on the scenario. Card timings measure simulated sensor work. The router communicates query freshness through `x-router-lifetime`. The outer HTTP header can be `private, no-cache` even when the query is fresh.
- **Browser.** The cache screen uses Fetch with dedicated HTTP endpoints. Try all six `Request.cache` modes, version changes, languages, and failures. Keep the browser cache enabled when testing reuse.
- **Local proxy.** The proxy uses `http-cache-semantics` with seven request options. An ID isolates each experiment. A process retains up to 128 experiments. The [catalog](src/cache/catalog.ts) offers 15 scenarios across the two targets, including explicit and heuristic expiration, ETag, Last-Modified, Vary, and private, public, and stale responses. The local proxy models a subset of CDN behavior and vendor extensions.

## Repeatable tests

The browser scripts require Playwright’s Chromium and WebKit. Run them from the repository root. The navigation suite starts isolated servers to keep your logbook untouched.

```sh
npm test --workspace @adeptus-example/orbit
npm run qa:orbit
npm run test:streaming --workspace @adeptus-example/orbit
npm run test:render --workspace @adeptus-example/orbit
npm run test:mcp --workspace @adeptus-example/orbit
npm run build --workspace @adeptus-example/orbit
npm run test:preview --workspace @adeptus-example/orbit
```

- `qa:orbit` runs [navigation and synchronization](test/browser.mjs), [cache tests with temporary profiles](test/cache.browser.mjs), and [SSR and CSR comparisons](test/render.mjs). It uses ports 5481, 5488, and 5486 when available. Run the comparison separately with `test:render`. Assertions check content and requests. Timings are diagnostic.
- `qa:orbit` also runs `test:streaming`. The [delivery comparison](test/streaming.browser.mjs) checks SSR, the original HTML, the DOM, network traffic, the panel, and MCP in Chromium, including delayed hydration. The [regions test](test/regions.browser.mjs) checks rejections, counter state, and grouped display in Chromium and WebKit. The isolated servers use 5491 and 5493 when available.
- The [MCP test](test/mcp.mjs) needs the SSR development server running. Set `ORBIT_URL` if you changed the port. It opens its own Chromium tab, queries `/__adeptus/mcp`, and compares the journal with network traffic. It pauses SSE for 14 seconds, simulates a WebSocket disconnect, and checks automatic EventSource reconnection. It stores no message bodies.
- `test:preview` requires a local build. It tests navigation, streaming, and both transports in both browser engines with DevTools disabled.
