import { Context, Effect, Layer, Match, MutableRef, Option, Schema, SubscriptionRef } from "effect"
import { Edit, initialShared, type Channel, type Frame, type Link, type Update } from "./protocol"
import { appendFrame, historyAt } from "./telemetry"
import { channel, events, operations } from "./transport"

export { ids, SatelliteId, Sample, Link, Shared, type Channel } from "./protocol"
export { telemetryAt } from "./telemetry"

const validate = Schema.decodeUnknownOption(Edit)
const makeLive = Effect.gen(function* () {
  const history = yield* SubscriptionRef.make(historyAt())
  const shared = yield* SubscriptionRef.make(initialShared)
  const lastSaved = yield* SubscriptionRef.make(0)
  const feedback = yield* SubscriptionRef.make("")
  const link = yield* SubscriptionRef.make<Link>({
    sse: "connecting",
    ws: "connecting",
    sequence: 0,
    gaps: 0,
    replayed: 0,
    peers: 0,
  })
  const active = MutableRef.make<WebSocket | undefined>(undefined)
  const inform = (message: string) => SubscriptionRef.set(feedback, message)

  const ingest = Effect.fnUntraced(function* (frame: Frame) {
    const { sequence } = yield* SubscriptionRef.get(link)
    if (frame.sequence <= sequence) return
    const skipped = sequence === 0 ? 0 : frame.sequence - sequence - 1
    yield* SubscriptionRef.update(history, (was) =>
      sequence === 0 || skipped > 0 ? historyAt(frame.samples.aura.at) : appendFrame(was, frame),
    )
    yield* SubscriptionRef.update(link, (was) => ({
      ...was,
      sequence: frame.sequence,
      replayed: was.replayed + Number(frame.replay),
      gaps: was.gaps + skipped,
    }))
  })

  const sync = Effect.fnUntraced(function* (update: Update) {
    yield* SubscriptionRef.update(lastSaved, (version) =>
      Match.value(update.result).pipe(
        Match.when("saved", () => update.shared.version),
        Match.orElse(() => (version > update.shared.version ? 0 : version)),
      ),
    )
    const previous = yield* SubscriptionRef.get(shared)
    const changed = previous.version !== update.shared.version || previous.note !== update.shared.note
    if (changed) yield* SubscriptionRef.set(shared, update.shared)
    yield* SubscriptionRef.update(link, (was) => ({ ...was, ws: "online" as const, peers: update.peers }))
    yield* Match.value(update.result).pipe(
      Match.when("saved", () => inform("Nota guardada · v" + update.shared.version)),
      Match.when("conflict", () =>
        inform("Conflicto de versión. Otra consola editó la nota. Revisa la última versión."),
      ),
      Match.when("invalid", () => inform("Nota inválida. Máximo 180 caracteres.")),
      Match.when("sync", () =>
        inform("Nota sincronizada · v" + update.shared.version).pipe(Effect.when(Effect.succeed(changed))),
      ),
      Match.exhaustive,
    )
  })

  const sse = yield* channel(events(link, ingest), (sse) => SubscriptionRef.update(link, (was) => ({ ...was, sse })))
  const ws = yield* channel(operations(active, sync), (ws) =>
    SubscriptionRef.update(link, (was) => ({ ...was, ws, peers: 0 })),
  )
  const channels = { sse, ws }
  const connect = Effect.andThen(sse.connect, ws.connect)
  const save = Effect.fn("Orbit.save")(function* (note: string, version: number) {
    const command = validate({ note, version })
    if (Option.isNone(command)) return yield* inform("Nota inválida. Máximo 180 caracteres.")
    const socket = active.current
    if (!socket || socket.readyState !== WebSocket.OPEN)
      return yield* inform("Sin conexión. Vuelve a intentarlo al reconectar.")
    yield* Effect.try(() => socket.send(JSON.stringify(command.value))).pipe(
      Effect.match({
        onFailure: () => "No se envió la nota. Inténtalo de nuevo.",
        onSuccess: () => "Enviando…",
      }),
      Effect.flatMap(inform),
    )
  })

  return {
    history,
    shared,
    feedback,
    link,
    save,
    connect,
    lastSaved,
    pause: (name: Channel) => channels[name].set("pause"),
    resume: (name: Channel) => channels[name].set("receive"),
    drop: (name: Channel) => channels[name].set("drop"),
  }
})

/** SSR builds the same deterministic snapshot as hydration. Only a mounted
 * shell runs connect and owns the two fibers, including their retry timers. */
export class OrbitLive extends Context.Service<OrbitLive, Effect.Success<typeof makeLive>>()("orbit/Live") {
  static readonly layer = Layer.effect(OrbitLive, makeLive)
}
