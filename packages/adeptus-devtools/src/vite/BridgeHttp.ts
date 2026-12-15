import { ByteSize, Effect, Option, Schema } from "effect"
import { HttpIncomingMessage, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { Replay } from "@adeptus/core"
import { BRIDGE_PATHS, BridgeCommand } from "../BridgeProtocol"
import type { BridgeSessions, BridgeTab } from "./BridgeSessions"
import type { createRuns } from "./HeadlessRuns"

const decodeCommand = Schema.decodeUnknownOption(Schema.toCodecJson(BridgeCommand))
const encodeRecording = Schema.encodeSync(Schema.toCodecJson(Replay.Recording))

/** The largest body the bridge reads. */
export const maxBody = 1_048_576

const noStore = { "cache-control": "no-store" }

export const json = (status: number, body: unknown) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: noStore, contentType: "application/json; charset=utf-8" })

/** The request's body as text, or none when it is larger than the bridge reads or the
 * client left before sending all of it. */
export const boundedText = (request: HttpServerRequest.HttpServerRequest) =>
  request.text.pipe(Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(maxBody)), Effect.option)

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

/** The request's JSON body, an empty one read as `{}`, or none. */
const jsonBody = Effect.flatMap(HttpServerRequest.HttpServerRequest, boundedText).pipe(
  Effect.map(Option.flatMap((text) => decodeJson(text || "{}"))),
)
const withJson = <E, R>(handle: (body: unknown) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  Effect.flatMap(
    jsonBody,
    Option.match({
      onNone: () => Effect.succeed(json(400, { error: "Expected a JSON body of at most 1 MiB" })),
      onSome: handle,
    }),
  )

const SafeInt = Schema.NumberFromString.check(Schema.isInt())
/** A page of the journal: from an arrival cursor, or from a legacy sequence, never both. */
const JournalPage = Schema.Struct({
  cursor: Schema.optionalKey(SafeInt.check(Schema.isGreaterThanOrEqualTo(0))),
  since: Schema.optionalKey(SafeInt),
  limit: Schema.optionalKey(SafeInt.check(Schema.isGreaterThanOrEqualTo(1))),
}).check(Schema.makeFilter((page) => page.cursor === undefined || page.since === undefined))

const readPage = ({ tabId, store }: BridgeTab) =>
  HttpServerRequest.schemaSearchParams(JournalPage).pipe(
    Effect.map(({ cursor, since, limit }) => json(200, { tabId, ...store.readJournal(cursor, limit, since) })),
    Effect.catch(() =>
      Effect.succeed(
        json(400, {
          error: "Expected a positive limit and either a non-negative cursor or legacy since sequence.",
        }),
      ),
    ),
  )

const searchOf = Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
  Option.match(HttpServerRequest.toURL(request), {
    onNone: () => new URLSearchParams(),
    onSome: (url) => url.searchParams,
  }),
)

/** The tab a request names with `?tabId`, or the only one; otherwise why there is none. */
const withTab = <R>(
  sessions: BridgeSessions,
  handle: (tab: BridgeTab) => Effect.Effect<HttpServerResponse.HttpServerResponse, never, R>,
) =>
  Effect.flatMap(searchOf, (search) => {
    const selected = sessions.select(search.get("tabId") ?? undefined)
    return "tab" in selected
      ? handle(selected.tab)
      : Effect.succeed(json(selected.status, { error: selected.error, tabs: sessions.listTabs() }))
  })

/** What the bridge needs beside the live tabs: headless runs when enabled, and the
 * pop-out page as the dev server transforms it. */
export interface BridgeHttpOptions {
  readonly sessions: BridgeSessions
  readonly runs: Option.Option<ReturnType<typeof createRuns>>
  readonly popoutPage: (url: string) => Effect.Effect<string>
}

const routes = ({ sessions, runs, popoutPage }: BridgeHttpOptions) => {
  const path = (endpoint: string) => `${BRIDGE_PATHS.devtools}${endpoint}` as const
  const unavailable = Effect.succeed(json(404, { error: "Headless capture is disabled" }))
  const withRuns = <R>(
    handle: (registry: ReturnType<typeof createRuns>) => Effect.Effect<HttpServerResponse.HttpServerResponse, never, R>,
  ) => Option.match(runs, { onNone: () => unavailable, onSome: handle })
  return HttpRouter.addAll([
    HttpRouter.route(
      "GET",
      path("/popout"),
      Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
        Effect.map(popoutPage(request.url), (page) => HttpServerResponse.html(page)),
      ),
    ),
    HttpRouter.route(
      "GET",
      path("/tabs"),
      Effect.sync(() => json(200, { tabs: sessions.listTabs() })),
    ),
    HttpRouter.route(
      "POST",
      path("/runs"),
      withRuns((registry) =>
        Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
          registry.authorized(request.headers.authorization)
            ? withJson((body) =>
                Effect.succeed(
                  registry.accept(body) ? json(202, { accepted: true }) : json(400, { error: "Invalid run batch" }),
                ),
              )
            : Effect.succeed(json(401, { error: "Invalid token" })),
        ),
      ),
    ),
    HttpRouter.route(
      "GET",
      path("/runs"),
      withRuns((registry) =>
        Effect.map(searchOf, (search) => {
          const { status, body } = registry.get(search)
          return json(status, body)
        }),
      ),
    ),
    HttpRouter.route("GET", path("/journal"), withTab(sessions, readPage)),
    HttpRouter.route(
      "DELETE",
      path("/journal"),
      withTab(sessions, ({ tabId, store }) =>
        Effect.sync(() => {
          store.clear()
          return json(200, { tabId, cleared: true })
        }),
      ),
    ),
    HttpRouter.route(
      "GET",
      path("/snapshot"),
      withTab(sessions, ({ tabId, store }) => Effect.sync(() => json(200, { tabId, snapshot: store.getSnapshot() }))),
    ),
    HttpRouter.route(
      "GET",
      path("/recording"),
      withTab(sessions, ({ store }) => Effect.sync(() => json(200, encodeRecording(store.getRecording())))),
    ),
    HttpRouter.route(
      "GET",
      path("/test"),
      withTab(sessions, ({ store }) =>
        Effect.sync(() =>
          HttpServerResponse.text(Replay.toVitest(store.getRecording()), {
            headers: noStore,
            contentType: "text/plain; charset=utf-8",
          }),
        ),
      ),
    ),
    HttpRouter.route(
      "POST",
      path("/command"),
      withTab(sessions, (tab) =>
        withJson((body) =>
          Effect.succeed(
            Option.match(decodeCommand(body), {
              onNone: () => json(400, { error: "Invalid BridgeCommand payload" }),
              onSome: (command) =>
                tab.dispatch(command)
                  ? json(202, { tabId: tab.tabId, status: "dispatched", sent: command._tag })
                  : json(503, { error: "Tab disconnected", tabId: tab.tabId }),
            }),
          ),
        ),
      ),
    ),
    HttpRouter.route(
      "*",
      path("/*"),
      Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
        Effect.succeed(json(404, { error: `Unknown devtools bridge endpoint: ${request.method} ${request.url}` })),
      ),
    ),
  ])
}

/** The bridge's HTTP endpoints over the live tabs, as a web handler. The caller
 * admits only this machine's own requests. */
export const bridgeHandler = (options: BridgeHttpOptions) =>
  HttpRouter.toWebHandler(routes(options), { disableLogger: true })
