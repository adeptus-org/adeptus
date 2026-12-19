# Show live server events on a page

Use a page resource for a value that settles once during navigation. Use a live feed for a sequence of updates after the page is usable. Here a button subscribes to an existing public report. The server and the first browser render both show "Ready". Only a click opens the connection.

Use [HttpApiSchema.StreamSse](https://effect.website/docs/v4/api/effect/http-api/HttpApiSchema#streamsse) from Effect for the response. Choose `data` for typed values or `events` when you need names and IDs. Here Effect encodes each event and a browser EventSource handles reconnection. An Effect HttpApi client can decode the same contract directly. Effect 4.2.1 marks this API unstable.

## Separate starting work from reading events

A live GET endpoint can receive requests, including cross-site requests. It does not apply the form action's origin check. Never start a job, charge an account or mutate state on this GET. A browser may repeat it on reconnect. Start work in an authenticated, authorized form action or a CSRF-protected POST. Give the reader an opaque job ID and authorize access on every connection, including resumes. Keep prompts and credentials out of URLs.

For a private, same-origin browser feed, enforce an explicit allowlist of trusted hosts at the server or proxy, including the expected port in development. Compare against the configured origin, never one inferred from untrusted request headers. Check the request's Origin when present and reject cross-origin traffic, including a Sec-Fetch-Site value other than same-origin. If you require browser origin evidence, deny requests that supply none. Fetch metadata alone cannot validate the host or identify the reader. Apply the policy in HTTP middleware before opening the stream. See [OWASP's CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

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
import { Effect, Layer, Schedule, Schema, Stream } from "effect"
import { HttpServer } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { wire, type Update } from "./report"

const report: readonly Update[] = [
  { _tag: "Progress", text: "Reading results" },
  { _tag: "Done", text: "All checks passed" },
]
const events = report.map((item, i) => ({ id: String(i + 1), event: item._tag, data: item }))
const feed = HttpApiEndpoint.get("report", "/live/report", {
  success: HttpApiSchema.StreamSse({
    events: Schema.Struct({ id: Schema.String, event: Schema.Literals(["Progress", "Done"]), data: wire }),
    keepAlive: "15 seconds",
  }),
})
const api = HttpApi.make("reports").add(HttpApiGroup.make("live").add(feed))
const handlers = HttpApiBuilder.group(api, "live", (group) =>
  group.handle("report", ({ request }) => {
    const previous = events.findIndex((item) => item.id === request.headers["last-event-id"])
    const remaining = Stream.fromIterable(events.slice(previous + 1))
    return Effect.succeed(remaining.pipe(Stream.schedule(Schedule.spaced("250 millis"))))
  }),
)

export const apiPrefixes = ["/live"]
export const routes = HttpApiBuilder.layer(api).pipe(Layer.provide(handlers), Layer.provide(HttpServer.layerServices))
```

On automatic reconnect, [EventSource sends Last-Event-ID](https://html.spec.whatwg.org/multipage/server-sent-events.html#the-last-event-id-header). The server resumes after that ID. Unknown IDs replay this small public log. Use a durable cursor and a snapshot for a gap in a retained log. A new EventSource starts fresh.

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
export const app = App.define({ pages: [home, report] })
```

Visit `/report`, click twice and check that only one connection opens. Leave before completion and check that it closes. Return and check the initial status. For a deterministic service test, replace the network source with a finite stream or a controlled queue. Verify the browser connection separately.
