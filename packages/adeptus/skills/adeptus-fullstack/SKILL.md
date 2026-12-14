---
name: adeptus-fullstack
description: Implement Adeptus SSR, streaming resources, hydration, HTTP queries, form actions, request sessions and public runtime configuration.
---

Read node_modules/@adeptus/core/AGENTS.md. Trace one URL through the shared tree, server handler and browser entry.

## Document and data

1. Put one <!--router-view--> inside the root and <!--router-tail--> after it. Construct ServerRouter.handler(app) from @adeptus/core/server. Run handle(request) with DocumentShell.layer(html), the layer from @adeptus/core/renderer/template and the request's Session. Use Session.anonymous for public pages. Keep private credentials server-side. Partition reads by an opaque identity and agree on identity during hydration.
2. Declare Query.Service with argument, success and error schemas. Query.endpoint needs a static same-origin path and onTransportError mapping. Supply the service's toLayer(realFetch) to SSR and the HTTP handler. Register queryRoute(endpoint) from @adeptus/core/server/http with HttpRouter.provideRequest(reads) before the HTML fallback. Supply toLayer(endpoint.fetch) to start with hydrate enabled. Check that initial data is adopted and later navigation reaches the endpoint.
3. Put secondary reads under resources. Render ui.stream(page.resources.report, ...) with pending, success and failure views. Check raw chunks with curl -N and verify late settlement in the browser.
4. Define only serializable public settings with PublicConfig.Service from @adeptus/core/web. Read them with PublicConfig.read before startup. Inspect emitted HTML for unintended private values.

## Writes

Share FormAction.define from @adeptus/core between route action and server. Bind the implementation with ServerActions.bind(route, intent, form, handler) from @adeptus/core/server. Dispatch via ServerActions.handler(app.tree, [binding]) before the document fallback. Preserve same-origin checks, enforce authorization in the server handler and validate form input. Test invalid input, denied access, successful invalidation and rollback. Verify response status as well as rendered output.
