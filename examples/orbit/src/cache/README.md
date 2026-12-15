# HTTP cache lab

Open `/cache` and choose **Compare ×2**. Select a read to inspect the URL, validators sent to the origin, and response headers. `CacheLab` keeps 30 rows of local history. **Reset** creates a new URL on the next read and leaves the rest of the browser cache intact.

| Experiment                | What to check                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| No-cache or Last-Modified | A second read may show 304 at the origin and 200 in the browser.                                                                                       |
| Public                    | Publish v2 after reading v1. Try `default` and then `reload`.                                                                                          |
| Private or S-maxage       | Switch between the browser and the proxy to compare their decisions.                                                                                   |
| Vary                      | Switch from EN to ES and back to EN on the same URL. The station name changes with the language.                                                       |
| Stale-while-revalidate    | On the proxy, read, publish v2, wait 2 seconds, and read twice.                                                                                        |
| Stale-if-error            | On the proxy, read, wait 2 seconds, simulate a failure, then read again within 30 seconds. The origin should record 503 and the client should keep v1. |
| Mandatory validation      | Try `max-stale=60` on an expired copy with and without mandatory validation.                                                                           |

The browser applies [Fetch cache modes](https://developer.mozilla.org/en-US/docs/Web/API/Request/cache). The local proxy keeps a shared cache per experiment in the SSR process and evaluates [HTTP policies](https://www.rfc-editor.org/rfc/rfc9111.html) with `http-cache-semantics`. The outer response carries `no-store` to isolate the proxy. `x-orbit-policy` identifies the inner policy. You can compare decisions locally without deploying a CDN. The lab sends `no-transform` but does not test content transformations.

## Verify a read

Open Timeline in DevTools and search for `originStatus=304`, `representation=reused`, or `cacheLayer=proxy`. Each HTTP group has its own scale. In MCP, `get_trace` returns the same fields in `HttpReadRecorded`. The lab makes control requests. The router leaves them out of ordinary queries.

Each attempt carries an identifier in `x-orbit-attempt`. A `no-store` control read fetches the record for that attempt in the same session. The server retains the last 30 records. The ID stays out of the URL, `Vary`, and the journal. A browser 200 response may carry an `x-orbit-issued` marker that predates the read. This proves body reuse even when the lab observes no origin response. On the proxy, the cache decision identifies the body the client received.

The Fetch response remains visible if the control request fails or the record has expired. A dash in Origin means the lab lacks evidence. Without independent evidence of which body the client received, the representation stays `unobserved`.

The table measures the request and body read, excluding control calls. For browser [background revalidation](https://www.rfc-editor.org/rfc/rfc5861.html), the lab waits 120 ms before checking. Actual cache decisions depend on the browser engine and whether caching is enabled.

Run `node test/cache.browser.mjs` from `examples/orbit`. The tests use separate temporary profiles and discard them when done. In Playwright, WebKit with an ephemeral profile returned a network 200 on every read. With disk-backed profiles, the tests verified 304 responses and fresh response reuse in both engines.
