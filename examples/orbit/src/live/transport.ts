import { Effect, Match, MutableRef, Option, Queue, Schema, Stream, SubscriptionRef } from "effect"
import { eventsPath, Frame, socketPath, Update, type Link } from "./protocol"

type Work = Effect.Effect<void>
type Mode = "receive" | "pause" | "drop"
const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(Frame))
const decodeUpdate = Schema.decodeUnknownOption(Schema.fromJsonString(Update))
class LinkUnavailable extends Schema.TaggedError<LinkUnavailable>()("LinkUnavailable", { cause: Schema.Defect() }) {}
const open = <A>(create: () => A) => Effect.try({ try: create, catch: (cause) => new LinkUnavailable({ cause }) })

// Only callbacks cross the imperative boundary. The consumer applies changes
// serially, inside the view's scope. Interrupting a generation closes its socket.
export const events = (link: SubscriptionRef.SubscriptionRef<Link>, onFrame: (frame: Frame) => Work) =>
  Stream.callback<Work, LinkUnavailable>(
    Effect.fnUntraced(function* (queue) {
      const { sequence } = yield* SubscriptionRef.get(link)
      const feed = yield* Effect.acquireRelease(
        open(() => new EventSource(eventsPath + "?after=" + sequence)),
        (source) => Effect.sync(() => source.close()),
      )
      const state = (sse: Link["sse"]) => SubscriptionRef.update(link, (was) => ({ ...was, sse }))
      feed.onopen = () => Queue.offerUnsafe(queue, state("online"))
      feed.onmessage = (event) =>
        Option.match(decodeFrame(event.data), {
          onSome: (frame) => Queue.offerUnsafe(queue, onFrame(frame)),
          onNone: () => Queue.endUnsafe(queue),
        })
      feed.onerror = () => {
        // A transient error lets EventSource reconnect with Last-Event-ID.
        Queue.offerUnsafe(queue, state("offline"))
        if (feed.readyState === EventSource.CLOSED) Queue.endUnsafe(queue)
      }
    }),
    { bufferSize: 32, strategy: "sliding" },
  )

export const operations = (active: MutableRef.MutableRef<WebSocket | undefined>, onUpdate: (update: Update) => Work) =>
  Stream.callback<Work, LinkUnavailable>(
    Effect.fnUntraced(function* (queue) {
      const socket = yield* Effect.acquireRelease(
        open(() => {
          const address = new URL(socketPath, location.href)
          address.protocol = location.protocol === "https:" ? "wss:" : "ws:"
          return new WebSocket(address)
        }),
        (peer) =>
          Effect.sync(() => {
            if (active.current === peer) MutableRef.set(active, undefined)
            peer.close()
          }),
      )
      MutableRef.set(active, socket)
      socket.onmessage = (event) =>
        Option.match(decodeUpdate(event.data), {
          onSome: (update) => Queue.offerUnsafe(queue, onUpdate(update)),
          onNone: () => Queue.endUnsafe(queue),
        })
      socket.onclose = () => Queue.endUnsafe(queue)
    }),
    { bufferSize: 32, strategy: "sliding" },
  )

export const channel = Effect.fnUntraced(function* (
  source: Stream.Stream<Work, LinkUnavailable>,
  state: (status: Link["sse"]) => Work,
) {
  const mode = yield* SubscriptionRef.make<Mode>("receive")
  const retry = Effect.andThen(state("offline"), Effect.sleep("1500 millis"))
  const receive = Effect.forever(
    Effect.gen(function* () {
      yield* state("connecting")
      yield* Stream.runForEach(source, (work) => work).pipe(Effect.catchTag("LinkUnavailable", () => Effect.void))
      yield* retry
    }),
  )
  const connect = SubscriptionRef.changes(mode).pipe(
    Stream.switchMap((next) =>
      Stream.fromEffect(
        Match.value(next).pipe(
          Match.when("receive", () => receive),
          Match.when("pause", () => state("paused")),
          Match.when("drop", () => Effect.andThen(retry, receive)),
          Match.exhaustive,
        ),
      ),
    ),
    Stream.runDrain,
    Effect.forkScoped,
    Effect.asVoid,
  )
  return { connect, set: (next: Mode) => SubscriptionRef.set(mode, next) }
})
