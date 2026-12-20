import { Journal } from "@adeptus/core"
import { Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it, vi } from "@effect/vitest"
import * as Transport from "../src/Transport"
import { StreamId } from "../src/EventSourceUrl"

it.effect("marks only local EventSource paths with a unique connection id when a bridge is installed", () =>
  Effect.gen(function* () {
    const path = "/api/events?filter=a%20b&filter=c"
    expect(yield* Transport.eventSourceUrl(path)).toBe(path)
    const id = crypto.randomUUID()
    const mark = (url: string) => Transport.eventSourceUrl(url).pipe(Effect.provideService(StreamId, id))
    const first = yield* mark(path)
    expect(first.startsWith(`${path}&__adeptus_sse=${id}.`)).toBe(true)
    expect(yield* mark(path)).not.toBe(first)
    for (const other of [first, "//other.test/", "/\\other.test/", "https://other.test/"])
      expect(yield* mark(other)).toBe(other)
  }),
)

const observe = Effect.map(Transport.observe("shell", { feed: "sse" }), ({ feed }) => feed)
const timers = TestClock.testClockWith((clock) => Effect.sync(() => clock.stateUnsafe().sleeps.length))
const samples = (journal: Journal.Kept) =>
  Effect.map(journal.events, (events) => events.filter((event) => event._tag === "TransportRecorded"))

it.effect("batches accepted messages from the first receipt and reports only explicit gaps", () =>
  Effect.gen(function* () {
    const journal = yield* Journal.make()
    const channel = yield* observe.pipe(Effect.provideService(Journal.RouterJournal, journal))
    channel.connecting()
    yield* TestClock.adjust(50)
    channel.open()
    expect(yield* timers).toBe(0)
    for (let i = 1; i <= 1_000; i++) {
      const receipt = { sequence: i, replayed: i <= 12, note: "private" }
      channel.sequenced(receipt)
    }
    yield* TestClock.adjust(999)
    expect(yield* timers).toBe(1)
    expect(yield* samples(journal)).toMatchObject([{ phase: "connecting" }, { phase: "open", elapsedMs: 50 }])
    yield* TestClock.adjust(1)
    expect(yield* timers).toBe(0)
    channel.sequenced({ sequence: 1_010 })
    channel.sequenced({ sequence: 1_013, missing: 2 })
    channel.closed()
    const events = yield* samples(journal)
    expect(events.slice(2)).toMatchObject([
      { phase: "activity", messages: 1_000, replayed: 12, elapsedMs: 1_000, firstSequence: 1, lastSequence: 1_000 },
      { phase: "gap", missing: 2, firstSequence: 1_011, lastSequence: 1_012 },
      { phase: "activity", messages: 2, firstSequence: 1_010, lastSequence: 1_013 },
      { phase: "closed", elapsedMs: 1_000 },
    ])
    expect(events.every(Schema.is(Journal.RouterEvent))).toBe(true)
    expect(JSON.stringify(events)).not.toContain("private")
  }).pipe(Effect.provide(Transport.layer)),
)

it.effect("flushes on retry and unmount, cancels stale timers and ignores duplicate or late callbacks", () =>
  Effect.gen(function* () {
    const journal = yield* Journal.make()
    const released = yield* Effect.scoped(
      Effect.gen(function* () {
        const channel = yield* observe.pipe(Effect.provideService(Journal.RouterJournal, journal))
        channel.connecting()
        channel.connecting()
        channel.message()
        channel.open()
        channel.open()
        channel.message()
        yield* TestClock.adjust(600)
        channel.closed()
        channel.closed()
        channel.connecting()
        channel.open()
        channel.message()
        yield* TestClock.adjust(500)
        expect(yield* samples(journal)).toHaveLength(6)
        return channel
      }),
    )
    released.connecting()
    released.open()
    released.message()
    released.closed()
    expect(yield* timers).toBe(0)
    yield* TestClock.adjust(1_000)
    const events = yield* samples(journal)
    expect(events).toMatchObject([
      { phase: "connecting", attempt: 1 },
      { phase: "open", attempt: 1 },
      { phase: "activity", attempt: 1, elapsedMs: 600, messages: 1 },
      { phase: "closed", attempt: 1 },
      { phase: "reconnecting", attempt: 2 },
      { phase: "open", attempt: 2 },
      { phase: "activity", attempt: 2, elapsedMs: 500, messages: 1 },
      { phase: "closed", attempt: 2 },
    ])
    expect(events[2]).not.toHaveProperty("replayed")
    expect(new Set(events.map((event) => event.channelId)).size).toBe(1)
  }).pipe(Effect.provide(Transport.layer)),
)

it.effect("shares only the scope of sibling channels and resets identity on remount", () =>
  Effect.gen(function* () {
    const journal = yield* Journal.make()
    const mount = Effect.scoped(
      Effect.gen(function* () {
        const { a, b } = yield* Transport.observe("shell", { a: "sse", b: "sse" })
        a.connecting()
        b.connecting()
      }).pipe(Effect.provideService(Journal.RouterJournal, journal)),
    )
    yield* mount
    yield* mount
    const starts = (yield* samples(journal)).filter((e) => e.phase === "connecting")
    expect(starts).toHaveLength(4)
    expect(starts[0].scopeId).toBe(starts[1].scopeId)
    expect(starts[0].scopeId).not.toBe(starts[2].scopeId)
    expect(new Set(starts.map((e) => e.channelId)).size).toBe(4)
  }).pipe(Effect.provide(Transport.layer)),
)

it.effect("starts independent counters for new layers and stays silent outside the layer", () =>
  Effect.gen(function* () {
    const journal = yield* Journal.make()
    const mount = Effect.scoped(
      Effect.gen(function* () {
        const observer = yield* observe
        observer.connecting()
      }).pipe(Effect.provideService(Journal.RouterJournal, journal)),
    )
    yield* mount.pipe(Effect.provide(Transport.layer))
    yield* mount
    yield* mount.pipe(Effect.provide(Transport.layer))
    const starts = (yield* samples(journal)).filter((e) => e.phase === "connecting")
    expect(starts.map((e) => [e.scopeId, e.channelId])).toEqual([
      [1, 1],
      [1, 1],
    ])
  }),
)

it.effect("keeps a disabled journal silent without scheduling a timer", () =>
  Effect.gen(function* () {
    const record = vi.fn()
    const channel = yield* observe.pipe(Effect.provideService(Journal.RouterJournal, { enabled: false, record }))
    channel.connecting()
    channel.open()
    channel.message()
    yield* TestClock.adjust(100)
    expect(yield* timers).toBe(0)
    channel.closed()
    expect(record).not.toHaveBeenCalled()
  }).pipe(Effect.provide(Transport.layer)),
)
