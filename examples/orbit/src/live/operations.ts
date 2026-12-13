import type { IncomingMessage } from "node:http"
import type { Duplex } from "node:stream"
import { DateTime, Option, Schema } from "effect"
import { WebSocket, WebSocketServer } from "ws"
import { Edit, initialShared, socketPath, type Update } from "./protocol"

const decodeEdit = Schema.decodeUnknownOption(Schema.fromJsonString(Edit))

// In-memory, one shared operations notebook per running server. A single
// synchronous compare-and-append orders writes from competing tabs.
export const operations = () => {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 })
  let shared = initialShared
  const send = (peer: WebSocket, result: Update["result"]) => {
    if (peer.readyState !== WebSocket.OPEN) return
    if (peer.bufferedAmount > 64 * 1024) return peer.terminate()
    peer.send(JSON.stringify({ result, peers: sockets.clients.size, shared } satisfies Update))
  }
  const publish = (sender?: WebSocket) => {
    for (const peer of sockets.clients) send(peer, peer === sender ? "saved" : "sync")
  }
  const opened = (peer: WebSocket) => {
    peer.on("error", () => peer.terminate())
    peer.once("close", () => publish())
    peer.on("message", (data, binary) => {
      const edit = decodeEdit(!binary && Buffer.isBuffer(data) ? data.toString("utf8") : undefined)
      if (Option.isNone(edit)) return send(peer, "invalid")
      if (edit.value.version !== shared.version) return send(peer, "conflict")
      const { note } = edit.value
      const version = shared.version + 1
      const item = { version, at: DateTime.toEpochMillis(DateTime.nowUnsafe()), text: note }
      shared = { version, note, events: [item, ...shared.events.slice(0, 15)] }
      publish(peer)
    })
    publish()
  }

  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (req.url !== socketPath) return
    const { origin, host } = req.headers
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== host)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
      return
    }
    sockets.handleUpgrade(req, socket, head, opened)
  }
  return {
    upgrade,
    close: () => {
      for (const peer of sockets.clients) peer.terminate()
      sockets.close()
    },
  }
}
