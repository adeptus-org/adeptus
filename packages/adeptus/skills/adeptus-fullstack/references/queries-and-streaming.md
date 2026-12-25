# Queries, streamed resources and public configuration

A streamed page resource settles once. For repeated updates, see [live server events with HttpApiSchema.StreamSse and EventSource](live-events.md).

## One read for the server and the browser

A `Query.Service` declares the read's schemas. The server supplies the real implementation. The browser reaches it through a same-origin endpoint.

```ts
import { Effect, Schema } from "effect"
import { Query } from "@adeptus/core"

export class Title extends Query.Service<Title>()("app/Title", {
  success: Schema.String,
  error: Schema.String,
}) {}

export const endpoint = Query.endpoint(Title, {
  path: "/_data/title",
  onTransportError: () => "Title unavailable",
})
export const server = Title.toLayer(() => Effect.succeed("Home"))
export const client = Title.toLayer(endpoint.fetch)
```

With the generated entries, export `queries = [endpoint]` from `src/app.ts`. The browser entry provides `toLayer(endpoint.fetch)` for each one. Supply the server layer through `services` in `src/app.server.ts`. A page selects a read with `query: ({ params }) => Route.query(MyQuery, args)`. Include every input that changes the answer in the arguments.

## Limit how long a read may take

Adeptus sets no time limit on a read. If a request never answers, a page that waits for it stays pending, and a live feed's `refresh` waits behind it. Put the limit in the browser's fetch, where it can send the request again:

```ts
import { Effect, Schema } from "effect"
import { Query } from "@adeptus/core"

class Title extends Query.Service<Title>()("app/Title", {
  success: Schema.String,
  error: Query.TransportError,
}) {}
const endpoint = Query.endpoint(Title, { path: "/_data/title" })

/** Starts a read that takes too long again, with twice the time, up to two minutes. */
const limited = <A, E, R>(read: Effect.Effect<A, E, R>, seconds = 10): Effect.Effect<A, E, R> =>
  read.pipe(
    Effect.timeoutOrElse({
      duration: seconds * 1000,
      orElse: () => limited(read, Math.min(seconds * 2, 120)),
    }),
  )

export const queries = [endpoint]
export const client = {
  provide: Title.toLayer((args, ctx) => limited(endpoint.fetch(args, ctx))),
}
```

With the generated entries, export `queries` and `client` from `src/app.ts`. A layer in `client.provide` takes precedence over the endpoint's own fetch, and the server keeps its implementation. Each new try aborts the request before it. The limit applies to first loads, navigations and refreshes. To show an error instead of trying again, fail with the query's declared error in `orElse`.

## Stream slower reads

`resources` declares reads that start once the page is committed and arrive independently. The page draws each with `ui.stream` and its `loading`, `ready` and `error` branches.

The server can include a fresh result in the initial HTML. If it sends `loading` instead, the browser keeps showing it without JavaScript. A late `ready` or `error` arrives in a `<template>` that a script must insert. Even a fast query can arrive late. In the example below, put a required form and its feedback next to the heading and read their data from `page.data`. Stream only the optional report.

```ts
import { Effect, Schema } from "effect"
import { Query, Route } from "@adeptus/core"
import { Page } from "@adeptus/core/web"

const Report = Query.define("app/Report", {
  args: { id: Schema.String },
  success: Schema.String,
  fetch: ({ id }) => Effect.as(Effect.sleep("1 second"), "Report " + id),
})
export const project = Page.define({
  path: "/projects/:id",
  params: { id: Schema.String },
  load: { success: Schema.String, run: () => Effect.succeed("Project") },
  ssr: true,
  resources: ({ params }) => ({ report: Route.query(Report, { id: params.id }) }),
  view: (page, ui) =>
    ui.el(
      "article",
      {},
      ui.el("h1", {}, page.data),
      ui.stream(
        page.resources.report,
        {
          loading: () => ui.el("p", {}, "Loading the report…"),
          ready: (report) => ui.el("div", { class: "panel-body" }, report),
          error: () => ui.el("p", { role: "alert" }, "The report is unavailable"),
        },
        { class: "panel-region" },
      ),
    ),
})
```

On the server the document streams each resource as it settles. Check the raw chunks with `curl -N` and verify late arrival in the browser. A third argument to `Route.query` in `resources` sets the delivery policy: `"auto"` (default), `"hydrate-no-store"` or `"client"`.

### Scroll inside a panel

`ui.stream` draws `loading`, `ready` and `error` inside a `<div data-router-region>`. Its third argument sets attributes on that div. In a flex or grid layout, the wrapper is the item, so sizing `.panel-body` alone can leave the whole page scrolling.

For the example above, give the `article` a bounded height. Let the region shrink below its content height and make it a flex column so the ready branch can scroll under the heading:

```css
body {
  margin: 0;
}
article {
  height: 100vh;
  display: flex;
  flex-direction: column;
}
.panel-region {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.panel-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
```

If you cannot change the call, scope the selector to the panel, for example `.sidebar > [data-router-region]`. The attribute value identifies the region for streamed updates. Leave it to the renderer.

## Public runtime configuration

`PublicConfig.Service` from `@adeptus/core/web` declares serializable settings that the browser may read. Read them with `PublicConfig.read` before startup. Never put credentials there, and inspect the emitted HTML for unintended values.
