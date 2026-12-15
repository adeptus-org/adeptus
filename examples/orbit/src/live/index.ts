import { Boolean as Bool, Context, Effect, Layer, Match, MutableRef, Option, Schema, SubscriptionRef } from "effect"
import { Edit, initialShared, type Channel, type Frame, type Link, type Update } from "./protocol"
import { appendFrame, historyAt } from "./telemetry"
import { channel, events, operations, type Observers } from "./transport"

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
    return yield* Effect.when(
      Effect.gen(function* () {
        const skipped = Bool.match(sequence === 0, { onTrue: () => 0, onFalse: () => frame.sequence - sequence - 1 })
        yield* SubscriptionRef.update(history, (was) =>
          Bool.match(sequence === 0 || skipped > 0, {
            onTrue: () => historyAt(frame.samples.aura.at),
            onFalse: () => appendFrame(was, frame),
          }),
        )
        yield* SubscriptionRef.update(link, (was) => ({
          ...was,
          sequence: frame.sequence,
          replayed: was.replayed + Number(frame.replay),
          gaps: was.gaps + skipped,
        }))
        return skipped
      }),
      Effect.succeed(frame.sequence > sequence),
    )
  })

  const sync = Effect.fnUntraced(function* (update: Update) {
    yield* SubscriptionRef.update(lastSaved, (version) =>
      Match.value(update.result).pipe(
        Match.when("saved", () => update.shared.version),
        Match.orElse(() => Bool.match(version > update.shared.version, { onTrue: () => 0, onFalse: () => version })),
      ),
    )
    const previous = yield* SubscriptionRef.get(shared)
    const changed = previous.version !== update.shared.version || previous.note !== update.shared.note
    yield* Effect.when(SubscriptionRef.set(shared, update.shared), Effect.succeed(changed))
    yield* SubscriptionRef.update(link, (was) => ({ ...was, ws: "online" as const, peers: update.peers }))
    yield* Match.value(update.result).pipe(
      Match.when("saved", () => inform("Note saved · v" + update.shared.version)),
      Match.when("conflict", () =>
        inform("Version conflict. Another console edited the note. Review the latest version."),
      ),
      Match.when("invalid", () => inform("Invalid note. Use up to 180 characters.")),
      Match.when("sync", () =>
        inform("Note synced · v" + update.shared.version).pipe(Effect.when(Effect.succeed(changed))),
      ),
      Match.exhaustive,
    )
  })

  const sse = yield* channel(events(link, ingest), (sse) => SubscriptionRef.update(link, (was) => ({ ...was, sse })))
  const ws = yield* channel(operations(active, sync), (ws) =>
    SubscriptionRef.update(link, (was) => ({ ...was, ws, peers: 0 })),
  )
  const channels = { sse, ws }
  const connect = (observers: Observers) => Effect.andThen(sse.connect(observers.sse), ws.connect(observers.ws))
  const save = Effect.fn("Orbit.save")(function* (note: string, version: number) {
    const command = validate({ note, version })
    if (Option.isNone(command)) return yield* inform("Invalid note. Use up to 180 characters.")
    const socket = active.current
    if (!socket || socket.readyState !== WebSocket.OPEN) return yield* inform("Offline. Try again after reconnecting.")
    yield* Effect.try(() => socket.send(JSON.stringify(command.value))).pipe(
      Effect.match({
        onFailure: () => "Couldn’t send the note. Try again.",
        onSuccess: () => "Sending…",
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
