import type { IncomingMessage, ServerResponse } from "node:http"
import { Clock, DateTime, Effect, Option, Schedule, Schema, Stream } from "effect"
import { eventsPath, type Frame } from "./protocol"
import { frameAt } from "./telemetry"

const cursor = Schema.decodeUnknownOption(
  Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
)
const replayLimit = 12
const packet = (frame: Frame) => `id: ${frame.sequence}\ndata: ${JSON.stringify(frame)}\n\n`

// A deterministic source lets us reconstruct a bounded tail without retaining
// samples or running a timer when the last listener has left.
export const catchUp = (after: number, now: number): ReadonlyArray<Frame> => {
  if (after === 0 || after > now) return [frameAt(now, false)]
  const count = Math.min(replayLimit, now - after)
  return Array.from({ length: count }, (_, i) => frameAt(now - count + i + 1, true))
}

export const telemetryFeed = () => {
  const listeners = new Set<ServerResponse>()
  let running: AbortController | undefined
  const start = () => {
    const controller = new AbortController()
    running = controller
    let last = Math.floor(DateTime.toEpochMillis(DateTime.nowUnsafe()) / 1000)
    Stream.fromEffectSchedule(Clock.currentTimeMillis, Schedule.spaced("1 second")).pipe(
      Stream.runForEach((at) =>
        Effect.sync(() => {
          const sequence = Math.floor(at / 1000)
          if (sequence <= last) return
          last = sequence
          const data = packet(frameAt(sequence, false))
          // A slow reader reconnects at its last complete frame rather than
          // accumulating an unbounded buffer or stalling another console.
          for (const response of listeners) {
            if (response.writableNeedDrain) response.destroy()
            else response.write(data)
          }
        }),
      ),
      (loop) => Effect.runFork(loop, { signal: controller.signal }),
    )
  }

  const handle = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (req.url?.split("?")[0] !== eventsPath) return false
    if (req.method !== "GET") {
      res.writeHead(405, { Allow: "GET" }).end()
      return true
    }
    const search = new URL(req.url, "http://localhost").searchParams
    const after = Option.getOrElse(cursor(req.headers["last-event-id"] ?? search.get("after")), () => 0)
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    })
    res.write("retry: 1000\n\n")
    const now = Math.floor(DateTime.toEpochMillis(DateTime.nowUnsafe()) / 1000)
    for (const frame of catchUp(after, now)) res.write(packet(frame))
    listeners.add(res)
    res.once("close", () => {
      listeners.delete(res)
      if (listeners.size === 0) {
        running?.abort()
        running = undefined
      }
    })
    if (!running) start()
    return true
  }

  return {
    handle,
    close: () => {
      running?.abort()
      for (const res of listeners) res.end()
      listeners.clear()
    },
  }
}
