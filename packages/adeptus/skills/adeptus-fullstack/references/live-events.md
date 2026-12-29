# Show live server events on a page

Use a page resource for a value that settles once during navigation. Use a live feed for a sequence of updates after the page is usable. Here a button subscribes to an existing public report. The server and the first browser render both show "Ready". On `/report` a click opens the connection. On `/live-report` the browser starts reading as soon as the page mounts.

Use [HttpApiSchema.StreamSse](https://effect.website/docs/v4/api/effect/http-api/HttpApiSchema#streamsse) from Effect for the response. Choose `data` for typed values or `events` when you need names and IDs. Here Effect encodes each event and a browser EventSource handles reconnection. An Effect HttpApi client can decode the same contract directly. Effect 4.2.2 marks this API unstable.

## Separate starting work from reading events

A live GET endpoint can receive requests, including cross-site requests. It does not apply the form action's origin check. Never start a job, charge an account or mutate state on this GET. A browser may repeat it on reconnect. Start work in an authenticated, authorized form action or a CSRF-protected POST. Give the reader an opaque job ID and authorize access on every connection, including resumes. Keep prompts and credentials out of URLs.

For a private, same-origin browser feed, enforce an explicit allowlist of trusted hosts at the server or proxy, including the expected port in development. Compare against the configured origin, never one inferred from untrusted request headers. Check the request's Origin when present and reject cross-origin traffic, including a Sec-Fetch-Site value other than same-origin. If you require browser origin evidence, deny requests that supply none. Fetch metadata alone cannot validate the host or identify the reader. Apply the policy in HTTP middleware before opening the stream. See [OWASP's CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

On plain HTTP at a LAN address, browsers can omit `Sec-Fetch-Site` even for same-origin EventSource requests. Test private feeds over trusted HTTPS rather than relaxing the origin check.

## Share the wire schema

Each event carries the latest text, so replaying the same event is harmless. For deltas, deduplicate by stable event ID before appending.

```ts
// src/report.ts
import { Schema } from "effect"

export const Update = Schema.Union([
  Schema.TaggedStruct("Progress", { text: Schema.String }),
  Schema.TaggedStruct("Done", { text: Schema.String }),
])
export type Update = typeof Update.Type
export const wire = Schema.fromJsonString(Update)
```

## Mount the feed in the generated entry

Keep the starter's existing exports in `src/app.server.ts`. Export a native Effect route Layer. Use `Layer.mergeAll` to combine routes. The generated entry keeps service checks, discovered actions, queries, SSR options and cleanup. The HTTP router owns `/api` and `/_data` by default. Here the feed lives under `/live`, so we declare that prefix explicitly. Paths include the prefix.

```ts
// src/app.server.ts
import { Context, Effect, Layer, Schedule, Schema, Stream } from "effect"
import { HttpServer } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { wire, type Update } from "./report"

class Reports extends Context.Service<Reports, readonly Update[]>()("report/Reports") {}
export const appLayer = Layer.succeed(Reports, [
  { _tag: "Progress", text: "Reading results" },
  { _tag: "Done", text: "All checks passed" },
])
const feed = HttpApiEndpoint.get("report", "/live/report", {
  success: HttpApiSchema.StreamSse({
    events: Schema.Struct({ id: Schema.String, event: Schema.Literals(["Progress", "Done"]), data: wire }),
    keepAlive: "15 seconds",
  }),
})
const api = HttpApi.make("reports").add(HttpApiGroup.make("live").add(feed))
const handlers = HttpApiBuilder.group(api, "live", (group) =>
  group.handle("report", ({ request }) =>
    Effect.gen(function* () {
      const report = yield* Reports
      const events = report.map((item, i) => ({ id: String(i + 1), event: item._tag, data: item }))
      const previous = events.findIndex((item) => item.id === request.headers["last-event-id"])
      const remaining = Stream.fromIterable(events.slice(previous + 1))
      return remaining.pipe(Stream.schedule(Schedule.spaced("250 millis")))
    }),
  ),
)

export const apiPrefixes = ["/live"]
export const routes = HttpApiBuilder.layer(api).pipe(Layer.provide(handlers), Layer.provide(HttpServer.layerServices))
```

### Read services inside the handler

`appLayer` builds the shared report service once per entry. Read it with `yield* Reports` **inside** the function passed to `group.handle`. That function also sees services built for each request by `services` (or `requestLayer` in a manual entry). Reading it in the group builder or `Layer.unwrap` would require the service when registering the routes. For a dependency genuinely needed at registration, supply it to that Layer with `Layer.provide`. A library that builds its handlers from a service needs this: `handlers.pipe(Layer.provide(appLayer))` gives them the very services the app has, built once, as long as it is the same `appLayer` value. Never capture a viewer's identity at registration.

On automatic reconnect, [EventSource sends Last-Event-ID](https://html.spec.whatwg.org/multipage/server-sent-events.html#the-last-event-id-header). The server resumes after that ID. Unknown IDs replay this small public log. Use a durable cursor and a snapshot for a gap in a retained log. A new EventSource starts fresh.

An open feed can keep the old server entry alive across a Vite reload. For a service that needs exclusive access to storage, see [Own exclusive resources across server reloads](../SKILL.md#own-exclusive-resources-across-server-reloads).

## Own the connection in a page service

Bridge callbacks once with `Stream.callback`. Decode the payload and verify its tag against the event name. Let the browser retry transient disconnects. End on `Done` so a completed report does not reconnect.

```ts
// src/feed.ts
import { Cause, Context, Effect, FiberHandle, Layer, Option, Queue, Schema, Stream, SubscriptionRef } from "effect"
import { wire, type Update } from "./report"

class FeedError extends Schema.TaggedError<FeedError>()("FeedError", { message: Schema.String }) {}
const decode = Schema.decodeUnknownOption(wire)
const updates = Stream.callback<Update, FeedError>(
  Effect.fnUntraced(function* (queue) {
    const fail = (message: string) => Queue.failCauseUnsafe(queue, Cause.fail(new FeedError({ message })))
    const source = yield* Effect.acquireRelease(
      Effect.try({
        try: () => new EventSource("/live/report"),
        catch: () => new FeedError({ message: "Cannot open report" }),
      }),
      (source) => Effect.sync(() => source.close()),
    )
    const receive = (event: Event) => {
      if (!(event instanceof MessageEvent)) return
      const item = decode(event.data)
      if (Option.isNone(item) || item.value._tag !== event.type) return fail("Invalid report")
      Queue.offerUnsafe(queue, item.value)
    }
    source.addEventListener("Progress", receive)
    source.addEventListener("Done", receive)
    source.addEventListener("effect/http-api/stream/failure", () => fail("Report failed"))
    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) fail("Connection closed")
    }
  }),
)

export class Feed extends Context.Service<
  Feed,
  {
    readonly text: SubscriptionRef.SubscriptionRef<string>
    readonly watch: Effect.Effect<void>
  }
>()("report/Feed") {
  static readonly layer = Layer.effect(
    Feed,
    Effect.gen(function* () {
      const text = yield* SubscriptionRef.make("Ready")
      const active = yield* FiberHandle.make()
      const read = updates.pipe(
        Stream.takeUntil((item) => item._tag === "Done"),
        Stream.runForEach((item) => SubscriptionRef.set(text, item.text)),
        Effect.catch((error) => SubscriptionRef.set(text, error.message)),
      )
      return { text, watch: Effect.asVoid(FiberHandle.run(active, read, { onlyIfMissing: true })) }
    }),
  )
}
```

## Draw with a component

`follows` redraws the status from the service. A second click during the read keeps the same fiber. Leaving the page releases its layer, interrupts the fiber and closes EventSource. The HTTP stream can then release its resources when the host observes the disconnect. A separately started job has its own lifetime. To keep listening across sibling pages, move `provides` to their shared layout.

```ts
// src/app.ts
import { Effect } from "effect"
import { App, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Feed } from "./feed"

const Report = Page.component(
  {
    state: () => ({ watch: Button.local({ id: "watch-report" }) }),
    uses: { feed: Feed },
    follows: ({ feed }) => ({ text: feed.text }),
  },
  (_: {}, { feed }, ui, { text }) => {
    const { watch } = ui.state.value
    return ui.el(
      "section",
      {},
      watch.render({}, () => Button.Root(ui, watch, { attrs: { on: { click: () => feed.watch } } }, "Watch report")),
      ui.el("p", { role: "status" }, text),
    )
  },
)
const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
const report = Page.define({
  path: "/report",
  provides: Feed.layer,
  view: (page, ui) => ui.el("article", {}, Report(ui, {}), ui.el("a", { href: page.href(home) }, "Home")),
})
const connect = Page.ref<HTMLElement>()(() => Effect.flatMap(Feed, (feed) => feed.watch))
const liveReport = Page.define({
  path: "/live-report",
  provides: Feed.layer,
  view: (page, ui) =>
    ui.el("article", { ref: connect() }, Report(ui, {}), ui.el("a", { href: page.href(home) }, "Home")),
})
export const app = App.define({ pages: [home, report, liveReport] })
```

### Draw a long list that keeps growing

Draw each item with a keyed `Page.component` that has no `state`, and keep the object of an item that did not change: append with `[...items, next]`, and replace only the item that did. The list is drawn again on each message, and those rows are left as they are.

```ts
import { Page } from "@adeptus/core/web"

interface Step {
  readonly id: number
  readonly text: string
}

const StepRow = Page.component({ uses: {} }, ({ step }: { readonly step: Step }, _services, ui) =>
  ui.el("li", {}, step.text),
)
export const StepList = Page.component(
  { uses: {} },
  ({ steps }: { readonly steps: ReadonlyArray<Step> }, _services, ui) =>
    ui.el("ol", {}, ...steps.map((step) => StepRow(ui, { key: step.id, step }))),
)
```

A row with `state`, or with a component that has some or follows a ref inside it, is described again each time. So is every row while the DevTools are on: measure a long list in a production build.

### Start reading when the page opens

Choose the `/live-report` variant for automatic start. The stable `Page.ref` calls `feed.watch` on mount in the browser. It does not run during SSR or again on each status update. The page service owns the connection and releases it on navigation. The component draws every update. Keep the button if users can replay the report after completion.

Visit `/live-report` directly, then navigate away and back. Expect one fresh subscription per visit and a closed connection for the page you left.

Visit `/report`, click twice and check that only one connection opens. Leave before completion and check that it closes. Return and check the initial status. For a deterministic service test, replace the network source with a finite stream or a controlled queue. Verify the browser connection separately.

## Refresh a layout query from a live feed

If a sidebar lists running reports, leaving a detail page closes its reader while the job can still finish. Give the shared layout an independent feed. Have the server send the current version on connection and reconnection, then a new version whenever a report starts or finishes. Each message tells the layout to read the list again, even if the user has switched pages.

The layout's `provides` layer also runs during SSR. Run `ReportList.refresh({})` there because the layer has the router's `Cache` and `Loads` services. The browser-only `Page.ref` passes `RouterStatus` to the layer on mount. Wait for it **inside the fork** so rendering can finish. A `Deferred` starts the listener once, even if the ref mounts again.

```ts
// src/sidebar.ts
import { Context, Deferred, Effect, Layer, Queue, Schema, Stream, SubscriptionRef } from "effect"
import { Query, Route } from "@adeptus/core"
import { App, Page, RouterStatus, type RouterStatusShape } from "@adeptus/core/web"

export class ReportList extends Query.Service<ReportList>()("reports/List", {
  success: Schema.Array(Schema.String),
  error: Query.TransportError,
}) {}
export const queries = [Query.endpoint(ReportList, { path: "/live/reports/list" })]

const changes = Stream.callback<void>(
  Effect.fnUntraced(function* (queue) {
    const source = yield* Effect.acquireRelease(
      Effect.sync(() => new EventSource("/live/reports/versions")),
      (connection) => Effect.sync(() => connection.close()),
    )
    source.onmessage = () => {
      Queue.offerUnsafe(queue, undefined)
    }
  }),
)

class Sidebar extends Context.Service<
  Sidebar,
  {
    readonly start: (status: RouterStatusShape) => Effect.Effect<void>
  }
>()("reports/Sidebar") {}
const layer = Layer.effect(
  Sidebar,
  Effect.gen(function* () {
    const mounted = yield* Deferred.make<RouterStatusShape>()
    yield* Effect.forkScoped(
      Effect.gen(function* () {
        const { refresh } = yield* Deferred.await(mounted)
        const listKey = ReportList.keyOf({})
        const retries = SubscriptionRef.changes(refresh).pipe(
          Stream.debounce("5 seconds"),
          Stream.filter((status) => status._tag === "Failed" && status.failures.some(({ key }) => key === listKey)),
        )
        yield* Stream.runForEach(Stream.merge(changes, retries), () => Effect.orDie(ReportList.refresh({})))
      }),
    )
    return { start: (status) => Effect.asVoid(Deferred.succeed(mounted, status)) }
  }),
)
const connect = Page.ref<HTMLElement>()(() =>
  Effect.flatMap(Sidebar, (sidebar) => Effect.flatMap(RouterStatus, sidebar.start)),
)
const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Reports") })
const detail = Page.define({ path: "/detail", view: (_, ui) => ui.el("h1", {}, "Details") })
export const shell = App.layout({
  path: "/",
  pages: [home, detail],
  provides: layer,
  query: () => Route.query(ReportList, {}),
  view: (page, ui) => ui.el("div", {}, ui.el("aside", { ref: connect() }, page.data.join(", ")), ui.outlet()),
})
```

Register `shell` in `App.define`, re-export `queries` from `src/app.ts` and supply `ReportList.toLayer` with your server read in `src/app.server.ts`. Serve unnamed SSE messages at `/live/reports/versions` under the `/live` prefix above. Check that SSR opens no connection, sibling navigation keeps one connection, a completion after navigation refreshes the sidebar and leaving the layout closes the connection.

### Choose refresh for events and invalidate for writes

Messages can arrive faster than the list loads. `refresh` lets the read under way reach the screen, then reads once more, however many messages came meanwhile. `ReportList.refreshAll` does the same for every entry of a query when the message does not say which one changed. Each visible entry waits only for its own reads. An entry nobody shows is read again on its next use.

`invalidate` rejects the read under way and starts another. Keep it for a person's own write, where an answer from before the save must never appear. In a feed with messages closer together than one read, it would restart every read and the screen would never change.

`refresh` returns without waiting for the read. A request that never answers keeps later refreshes waiting, so [limit how long the read may take](queries-and-streaming.md#limit-how-long-a-read-may-take).

### Recover from a failed refresh

`refresh` succeeds once the request is recorded. If the background read fails, the old list stays visible and the feed does not repeat its message. The `retries` stream above waits five seconds, then checks that `ReportList` is still among the failed queries. Debounce before filtering: an `Idle` update cancels a pending retry. Leaving the layout stops both streams.

If a query can fail permanently, such as for a deleted record, check `error` in `failures` before retrying. To let the reader decide instead, draw a button while the status is `Failed`. A resource reports `Failed` in its own state.
