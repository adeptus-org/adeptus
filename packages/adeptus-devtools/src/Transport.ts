import { Boolean as Bool, Clock, Context, Effect, FiberHandle, Layer, MutableRef, Option, Record, Ref, Schema, type Scope } from "effect"
import { constVoid } from "effect/Function"
import { Journal } from "@adeptus/core"
import type { Observer, Receipt } from "./TransportObserver"
import { noopTransport } from "./TransportNoop"

export { type Observer, Receipt } from "./TransportObserver"

type Sample = typeof Journal.TransportRecorded.Type
type Channel = Pick<Sample, "route" | "transport" | "scopeId" | "channelId">

// Each DevTools installation owns two counters. No scope, observer or
// application value is retained by the session.
const counter = Effect.map(Ref.make(0), ref => Ref.updateAndGet(ref, n => n + 1))
const counters = Effect.all({ scope: counter, channel: counter })
const Session = Context.Reference<Option.Option<Effect.Success<typeof counters>>>("adeptus/devtools/TransportSession", {
  defaultValue: Option.none,
})
export const layer = Layer.effect(Session, Effect.map(counters, Option.some))

const State = Schema.TaggedUnion({
  Idle: {},
  Opening: { since: Schema.BigInt },
  Open: { since: Schema.BigInt },
  Disposed: {},
})

const Window = Schema.Struct({
  start: Schema.BigInt,
  messages: Schema.mutableKey(Schema.Natural),
  replayed: Schema.mutableKey(Journal.TransportRecorded.fields.replayed),
  firstSequence: Schema.mutableKey(Journal.TransportRecorded.fields.firstSequence),
  lastSequence: Schema.mutableKey(Journal.TransportRecorded.fields.lastSequence),
})
type Window = typeof Window.Type

const attach = Effect.fnUntraced(function*(channel: Channel, journal: Journal.RouterJournal) {
  const clock = yield* Clock.Clock
  const schedule = yield* FiberHandle.makeRuntime<never>()
  const now = () => clock.monotonicTimeNanosUnsafe()
  const elapsed = (start: bigint) => Math.max(0, Math.round(Number(now() - start) / 100_000) / 10)
  const attempt = MutableRef.make(0)
  const state = MutableRef.make<typeof State.Type>({ _tag: "Idle" })
  const batch = MutableRef.make(Option.none<Window>())
  const record = (phase: Sample["phase"], detail: Pick<Sample,
    "elapsedMs" | "messages" | "replayed" | "firstSequence" | "lastSequence" | "missing"> = {}) =>
    journal.record({
      _tag: "TransportRecorded", seq: 0, at: clock.currentTimeMillisUnsafe(), ...channel, attempt: attempt.current, phase, ...detail,
    })

  const flush = () => Option.match(MutableRef.getAndSet(batch, Option.none()), {
    onNone: constVoid,
    onSome: ({ start, ...counts }) => {
      record("activity", { ...counts, elapsedMs: elapsed(start) })
    },
  })
  // One timer per active window, replaced on retry and interrupted on unmount.
  const newWindow = (): Window => {
    const pending = { start: now(), messages: 0 }
    MutableRef.set(batch, Option.some(pending))
    schedule(Effect.delay(Effect.sync(flush), "1 second"))
    return pending
  }
  const count = (pending: Window, { sequence, replayed, missing = 0 }: Receipt) => {
    pending.firstSequence ??= sequence
    pending.lastSequence = sequence
    Option.match(Option.fromUndefinedOr(replayed), {
      onNone: constVoid,
      onSome: value => { pending.replayed = (pending.replayed ?? 0) + Number(value) },
    })
    Bool.match(missing > 0 && sequence >= missing, {
      onTrue: () => record("gap", { firstSequence: sequence - missing, lastSequence: sequence - 1, missing }),
      onFalse: constVoid,
    })
  }
  const accept = (update: (pending: Window) => void) => State.matchOrElse(state.current, {
    Open: () => {
      const pending = Option.getOrElse(batch.current, newWindow)
      pending.messages++
      update(pending)
    },
  }, constVoid)
  const finish = ({ since }: Pick<typeof State.cases.Open.Type, "since">) => {
    MutableRef.set(state, { _tag: "Idle" })
    flush()
    record("closed", { elapsedMs: elapsed(since) })
  }
  const closed = () => State.matchOrElse(state.current, { Opening: finish, Open: finish }, constVoid)
  yield* Effect.addFinalizer(() => Effect.sync(() => {
    closed()
    MutableRef.set(state, { _tag: "Disposed" })
  }))
  return {
    connecting: () => State.matchOrElse(state.current, {
      Idle: () => {
        MutableRef.set(state, { _tag: "Opening", since: now() })
        const first = MutableRef.incrementAndGet(attempt) === 1
        record(Bool.match(first, { onTrue: () => "connecting", onFalse: () => "reconnecting" }))
      },
    }, constVoid),
    open: () => State.matchOrElse(state.current, {
      Opening: ({ since }) => {
        MutableRef.set(state, { _tag: "Open", since: now() })
        record("open", { elapsedMs: elapsed(since) })
      },
    }, constVoid),
    message: () => accept(constVoid),
    sequenced: receipt => accept(pending => count(pending, receipt)),
    closed,
  } satisfies Observer
})

/** Call once per mount with its channels. Their attempts are independent,
 * their lifetime belongs to the calling scope. No global listeners. */
export const observe = <K extends string>(
  route: Sample["route"],
  channels: Readonly<Record<K, Sample["transport"]>>,
): Effect.Effect<Readonly<Record<K, Observer>>, never, Scope.Scope> =>
  Effect.gen(function*() {
    const journal = yield* Journal.RouterJournal
    const session = yield* Session
    const observers = Record.map(channels, () => noopTransport)
    for (const ids of Option.toArray(Option.filter(session, () => journal.enabled))) {
      const scopeId = yield* ids.scope
      for (const [key, transport] of Record.toEntries(channels)) {
        const channelId = yield* ids.channel
        observers[key] = yield* attach({ route, scopeId, transport, channelId }, journal)
      }
    }
    return observers
  })
