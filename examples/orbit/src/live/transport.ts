import type { Transport } from "@adeptus/devtools"
import { Boolean as Bool, Effect, Match, MutableRef, Option, Queue, Schema, Stream, SubscriptionRef } from "effect"
import { eventsPath, Frame, socketPath, Update, type Channel, type Link } from "./protocol"

export type Observers = Readonly<Record<Channel, Transport.Observer>>
type Work = Effect.Effect<void>
const Mode = Schema.Literals(["receive", "pause", "drop"])
type Mode = typeof Mode.Type
const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(Frame))
const decodeUpdate = Schema.decodeUnknownOption(Schema.fromJsonString(Update))
class LinkUnavailable extends Schema.TaggedError<LinkUnavailable>()("LinkUnavailable", { cause: Schema.Defect() }) {}
const open = <A>(create: () => A) => Effect.try({ try: create, catch: (cause) => new LinkUnavailable({ cause }) })

// Only callbacks cross the imperative boundary. The consumer applies changes
// serially, inside the view's scope. Interrupting a generation closes its socket.
export const events =
  (link: SubscriptionRef.SubscriptionRef<Link>, onFrame: (frame: Frame) => Effect.Effect<Option.Option<number>>) =>
  (observer: Transport.Observer) =>
    Stream.callback<Work, LinkUnavailable>(
      Effect.fnUntraced(function* (queue) {
        const { sequence } = yield* SubscriptionRef.get(link)
        const feed = yield* Effect.acquireRelease(
          open(() => new EventSource(eventsPath + "?after=" + sequence)),
          (source) =>
            Effect.sync(() => {
              source.onopen = source.onmessage = source.onerror = null
              source.close()
            }),
        )
        const state = (sse: Link["sse"]) => SubscriptionRef.update(link, (was) => ({ ...was, sse }))
        feed.onopen = () => Queue.offerUnsafe(queue, Effect.sync(observer.open).pipe(Effect.andThen(state("online"))))
        // A duplicate yields None. Some(0) is an accepted, contiguous frame.
        const apply = (frame: Frame) =>
          Effect.map(onFrame(frame), (missing) => {
            if (Option.isSome(missing))
              observer.sequenced({ sequence: frame.sequence, replayed: frame.replay, missing: missing.value })
          })
        feed.onmessage = (event) =>
          Option.match(decodeFrame(event.data), {
            onSome: (frame) => Queue.offerUnsafe(queue, apply(frame)),
            onNone: () => Queue.endUnsafe(queue),
          })
        feed.onerror = () => {
          // A transient error lets EventSource reconnect with Last-Event-ID.
          Queue.offerUnsafe(queue, state("offline"))
          if (feed.readyState === EventSource.CLOSED) Queue.endUnsafe(queue)
          else
            Queue.offerUnsafe(
              queue,
              Effect.sync(() => {
                observer.closed()
                observer.connecting()
              }),
            )
        }
      }),
      { bufferSize: 32, strategy: "sliding" },
    )

export const operations =
  (active: MutableRef.MutableRef<WebSocket | undefined>, onUpdate: (update: Update) => Work) =>
  (observer: Transport.Observer) =>
    Stream.callback<Work, LinkUnavailable>(
      Effect.fnUntraced(function* (queue) {
        const socket = yield* Effect.acquireRelease(
          open(() => {
            const address = new URL(socketPath, location.href)
            address.protocol = Bool.match(location.protocol === "https:", {
              onTrue: () => "wss:",
              onFalse: () => "ws:",
            })
            return new WebSocket(address)
          }),
          (peer) =>
            Effect.sync(() => {
              MutableRef.compareAndSet(active, peer, undefined)
              peer.onopen = peer.onmessage = peer.onclose = null
              peer.close()
            }),
        )
        MutableRef.set(active, socket)
        socket.onopen = observer.open
        socket.onmessage = (event) =>
          Option.match(decodeUpdate(event.data), {
            onSome: (update) => Queue.offerUnsafe(queue, Effect.map(onUpdate(update), observer.message)),
            onNone: () => Queue.endUnsafe(queue),
          })
        socket.onclose = () => Queue.endUnsafe(queue)
      }),
      { bufferSize: 32, strategy: "sliding" },
    )

export const channel = Effect.fnUntraced(function* (
  source: (observer: Transport.Observer) => Stream.Stream<Work, LinkUnavailable>,
  state: (status: Link["sse"]) => Work,
) {
  const mode = yield* SubscriptionRef.make<Mode>("receive")
  const retry = Effect.andThen(state("offline"), Effect.sleep("1500 millis"))
  const connect = (observer: Transport.Observer) => {
    const input = source(observer)
    const receive = Effect.forever(
      Effect.gen(function* () {
        yield* state("connecting")
        observer.connecting()
        yield* Stream.runForEach(input, (work) => work).pipe(
          Effect.catchTag("LinkUnavailable", () => Effect.void),
          Effect.ensuring(Effect.sync(observer.closed)),
        )
        yield* retry
      }),
    )
    return SubscriptionRef.changes(mode).pipe(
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
  }
  return { connect, set: (next: Mode) => SubscriptionRef.set(mode, next) }
})
