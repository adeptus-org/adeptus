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
      catch: () => failure("network", "No se pudo abrir el canal de Coinbase."),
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
      fail(failure("network", "No se pudo suscribir al canal de Coinbase."))
    }
  }
  socket.onmessage = ({ data }) => {
    const frame = decodeFrame(data)
    if (Option.isNone(frame)) return fail(failure("invalid-data", "Se recibió un mensaje ilegible."))
    if (frame.value.type === "error") return fail(failure("disconnected", "Coinbase rechazó la suscripción."))
    // Subscription confirmations and future control messages carry no trade.
    if (frame.value.type !== "ticker") return
    const tick = decodeTick(frame.value)
    if (Option.isNone(tick)) return fail(failure("invalid-data", "Se recibió un precio con formato inesperado."))
    if (tick.value.product_id === id) Queue.offerUnsafe(queue, tick.value)
  }
  socket.onerror = () => fail(failure("network", "Falló la conexión con el canal de Coinbase."))
  socket.onclose = () => fail(failure("disconnected", "Coinbase cerró el canal en vivo."))
}), { bufferSize: 32, strategy: "sliding" }).pipe(
  Stream.timeoutOrElse({
    duration: "20 seconds",
    orElse: () => Stream.fail(failure("timeout", "No hubo operaciones para este mercado en 20 segundos.")),
  }),
)

export function runMarketFeed(id: string, signal: AbortSignal, onTick: (tick: Tick) => void, onError: (error: MarketError) => void) {
  return Effect.runFork(MarketFeed(id).pipe(
    Stream.runForEach((tick) => Effect.sync(() => { if (!signal.aborted) onTick(tick) })),
    Effect.catch((error) => Effect.sync(() => { if (!signal.aborted) onError(error) })),
  ), { signal })
}
