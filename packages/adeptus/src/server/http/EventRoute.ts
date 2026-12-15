import { Deferred, Duration, Effect, Option, Stream } from "effect"
import { Sse } from "effect/encoding"
import { HttpRouter, type HttpServerRequest, HttpServerResponse } from "effect/http"

/** One Server-Sent Event: its `data`, and the `id` a browser resumes after and the
 * `event` name it listens for, if it has them.
 *
 * @since 0.2.0
 * @category HTTP
 */
export interface ServerEvent {
  readonly data: string
  readonly id?: string
  readonly event?: string
}

/** What a stream of events is opened for: the request, and the id of the last event a
 * reconnecting browser saw (`Last-Event-ID`), to resume after it.
 *
 * @since 0.2.0
 * @category HTTP
 */
export interface EventRequest {
  readonly request: HttpServerRequest.HttpServerRequest
  readonly lastEventId: Option.Option<string>
}

/** How an event route keeps its browsers: how long one waits before it reconnects
 * (`retry`), and how often a comment keeps an idle connection open (`heartbeat`).
 *
 * @since 0.2.0
 * @category HTTP
 */
export interface EventRouteOptions {
  /** How long a browser waits before it reconnects once the stream ends or breaks
   * (sent first, as `retry:`). One second by default. */
  readonly retry?: Duration.Input
  /** How often a comment is sent while no event is, so that proxies keep the connection
   * open. 15 seconds by default. */
  readonly heartbeat?: Duration.Input
}

const HEADERS = {
  "cache-control": "no-store, no-transform",
  // Nginx and similar proxies would hold the events back to fill a buffer.
  "x-accel-buffering": "no",
}

const write = (event: ServerEvent) =>
  Sse.encoder.write({ _tag: "Event", event: event.event ?? "message", id: event.id, data: event.data })

/**
 * A `GET` route of Effect's HttpRouter that answers with `text/event-stream`: the
 * events of the stream `events` opens for each request, as they come, until it ends,
 * the client leaves, or the router is disposed. A stream that fails ends the response
 * and is logged: the browser reconnects after `retry`.
 *
 * Mount it as any route, on Node or a Worker: `mount("/live",
 * HttpRouter.toWebHandler(eventRoute("/live/feed", () => feed)))` beside a server
 * entry's `render`. Several readers of one source share it with `Stream.share` or a
 * `PubSub` in the Layer the route is provided.
 *
 * @example
 * ```ts
 * import { eventRoute, mount } from "@adeptus/core/server/http"
 * import { Option, Stream } from "effect"
 * import { HttpRouter } from "effect/http"
 *
 * const feed = eventRoute("/live/feed", ({ lastEventId }) => {
 *   const after = Number(Option.getOrElse(lastEventId, () => "0"))
 *   return Stream.make(after + 1, after + 2).pipe(Stream.map((n) => ({ id: String(n), data: String(n) })))
 * })
 *
 * // Exported from the server entry beside `render`.
 * export const { handleRequest, dispose, apiPrefixes } = mount("/live", HttpRouter.toWebHandler(feed))
 * ```
 *
 * @since 0.2.0
 * @category HTTP
 */
export const eventRoute = <E, R>(
  path: HttpRouter.PathInput,
  events: (opened: EventRequest) => Stream.Stream<ServerEvent, E, R>,
  options: EventRouteOptions = {},
) =>
  HttpRouter.use((router) =>
    Effect.gen(function* () {
      // Disposing the router ends the streams still open, instead of waiting for readers.
      const disposed = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Deferred.succeed(disposed, undefined))
      const retry = Sse.encoder.write(
        new Sse.Retry({ duration: Duration.fromInputUnsafe(options.retry ?? "1 second"), lastEventId: undefined }),
      )
      const heartbeat = Stream.tick(options.heartbeat ?? "15 seconds").pipe(
        Stream.drop(1),
        Stream.map(() => ":\n\n"),
      )
      yield* router.add("GET", path, (request) =>
        Effect.map(Effect.context<R>(), (services) => {
          const lastEventId = Option.fromUndefinedOr(request.headers["last-event-id"])
          const body = events({ request, lastEventId }).pipe(
            Stream.map(write),
            Stream.catchCause((cause) =>
              Stream.fromEffectDrain(Effect.logError("An event stream failed; its readers reconnect.", cause)),
            ),
            Stream.merge(heartbeat, { haltStrategy: "left" }),
            (written) => Stream.concat(Stream.make(retry), written),
            Stream.interruptWhen(Deferred.await(disposed)),
            Stream.encodeText,
            Stream.provideContext(services),
          )
          return HttpServerResponse.stream(body, { contentType: "text/event-stream; charset=utf-8", headers: HEADERS })
        }),
      )
    }),
  )
