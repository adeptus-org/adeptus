import type { IncomingMessage, ServerResponse } from "node:http"
import { Boolean as Bool, Match, Option, Schema } from "effect"
import { Replay } from "@adeptus/core"
import { BridgeCommand } from "../BridgeProtocol"
import type { BridgeTab } from "./BridgeSessions"

const decodeCommand = Schema.decodeUnknownOption(Schema.toCodecJson(BridgeCommand))
const encodeRecording = Schema.encodeSync(Schema.toCodecJson(Replay.Recording))

export const sendJson = (res: ServerResponse, status: number, body: unknown) => {
  res.statusCode = status
  res.setHeader("content-type", "application/json; charset=utf-8")
  res.setHeader("cache-control", "no-store")
  res.end(JSON.stringify(body))
}

const maxBody = 1_048_576

/** The request's body as text, or null when it is larger than the bridge accepts
 * or the client left before sending all of it. */
export const readText = async (req: IncomingMessage): Promise<string | null> => {
  const chunks: Array<Buffer> = []
  let size = 0
  try {
    for await (const chunk of req) {
      const part = Buffer.from(chunk)
      size += part.length
      if (size > maxBody) return null
      chunks.push(part)
    }
  } catch {
    return null
  }
  return Buffer.concat(chunks).toString("utf8")
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

export const withJson = async (req: IncomingMessage, res: ServerResponse, handle: (body: unknown) => void) => {
  const text = await readText(req)
  const body = text === null ? Option.none() : decodeJson(text || "{}")
  return Option.match(body, {
    onNone: () => sendJson(res, 400, { error: "Expected a JSON body of at most 1 MiB" }),
    onSome: handle,
  })
}

const readPage = (params: URLSearchParams, res: ServerResponse, { tabId, store }: BridgeTab) => {
  const integer = (key: string) => Option.getOrUndefined(Option.map(Option.fromNullishOr(params.get(key)), Number))
  const cursor = integer("cursor")
  const since = integer("since")
  const limit = integer("limit")
  const invalid =
    (cursor !== undefined && (!Number.isSafeInteger(cursor) || cursor < 0 || since !== undefined)) ||
    (since !== undefined && !Number.isSafeInteger(since)) ||
    (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
  return Bool.match(invalid, {
    onTrue: () =>
      sendJson(res, 400, {
        error: "Expected a positive limit and either a non-negative cursor or legacy since sequence.",
      }),
    onFalse: () => sendJson(res, 200, { tabId, ...store.readJournal(cursor, limit, since) }),
  })
}

export const serveTab = (
  req: IncomingMessage,
  res: ServerResponse,
  endpoint: string,
  params: URLSearchParams,
  tab: BridgeTab,
) => {
  const { tabId, store } = tab
  return Match.value(endpoint).pipe(
    Match.when("GET /journal", () => readPage(params, res, tab)),
    Match.when("DELETE /journal", () => {
      store.clear()
      sendJson(res, 200, { tabId, cleared: true })
    }),
    Match.when("GET /snapshot", () => sendJson(res, 200, { tabId, snapshot: store.getSnapshot() })),
    Match.when("GET /recording", () => sendJson(res, 200, encodeRecording(store.getRecording()))),
    Match.when("GET /test", () => {
      res.statusCode = 200
      res.setHeader("content-type", "text/plain; charset=utf-8")
      res.setHeader("cache-control", "no-store")
      res.end(Replay.toVitest(store.getRecording()))
    }),
    Match.when("POST /command", () =>
      withJson(req, res, (body) =>
        Option.match(decodeCommand(body), {
          onNone: () => sendJson(res, 400, { error: "Invalid BridgeCommand payload" }),
          onSome: (command) =>
            Bool.match(tab.dispatch(command), {
              onFalse: () => sendJson(res, 503, { error: "Tab disconnected", tabId }),
              onTrue: () => sendJson(res, 202, { tabId, status: "dispatched", sent: command._tag }),
            }),
        }),
      ),
    ),
    Match.orElse(() => sendJson(res, 404, { error: `Unknown devtools bridge endpoint: ${endpoint}` })),
  )
}
