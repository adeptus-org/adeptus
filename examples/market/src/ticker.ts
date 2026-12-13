import { Cause, Effect, Option, Queue, Schema, Stream } from "effect"
import { failure, MarketError, Tick } from "./market"

const tickerUrl = "wss://ws-feed.exchange.coinbase.com"
const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.StructWithRest(
  Schema.Struct({ type: Schema.String }), [Schema.Record(Schema.String, Schema.Unknown)],
)))
const decodeTick = Schema.decodeUnknownOption(Tick)

/** A view owns this subscription by running the stream in its scope. */
export const MarketFeed = (id: string) => Stream.callback<Tick, MarketError>(Effect.fnUntraced(function*(queue) {
  const socket = yield* Effect.acquireRelease(
    Effect.try({
      try: () => new WebSocket(tickerUrl),
      catch: () => failure("network", "Could not connect to the Coinbase feed."),
    }),
    (socket) => Effect.sync(() => {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
      socket.close()
    }),
  )
  const fail = (error: MarketError) => Queue.failCauseUnsafe(queue, Cause.fail(error))
  socket.onopen = () => {
    try {
      socket.send(JSON.stringify({ type: "subscribe", product_ids: [id], channels: ["ticker"] }))
    } catch {
      fail(failure("network", "Could not subscribe to the Coinbase feed."))
    }
  }
  socket.onmessage = ({ data }) => {
    const frame = decodeFrame(data)
    if (Option.isNone(frame)) return fail(failure("invalid-data", "Could not read a message from the feed."))
    if (frame.value.type === "error") return fail(failure("disconnected", "Coinbase rejected the subscription."))
    // Subscription confirmations and future control messages carry no trade.
    if (frame.value.type !== "ticker") return
    const tick = decodeTick(frame.value)
    if (Option.isNone(tick)) return fail(failure("invalid-data", "The feed returned an invalid price."))
    if (tick.value.product_id === id) Queue.offerUnsafe(queue, tick.value)
  }
  socket.onerror = () => fail(failure("network", "Could not connect to the Coinbase feed."))
  socket.onclose = () => fail(failure("disconnected", "Coinbase closed the live feed."))
}), { bufferSize: 32, strategy: "sliding" }).pipe(
  Stream.timeoutOrElse({
    duration: "20 seconds",
    orElse: () => Stream.fail(failure("timeout", "No trades arrived for this market in the last 20 seconds.")),
  }),
)

export function runMarketFeed(id: string, signal: AbortSignal, onTick: (tick: Tick) => void, onError: (error: MarketError) => void) {
  return Effect.runFork(MarketFeed(id).pipe(
    Stream.runForEach((tick) => Effect.sync(() => { if (!signal.aborted) onTick(tick) })),
    Effect.catch((error) => Effect.sync(() => { if (!signal.aborted) onError(error) })),
  ), { signal })
}
