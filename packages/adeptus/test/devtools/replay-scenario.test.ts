import { describe, expect, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Journal, NavigationId, Replay } from "../../src"
import { DataKey } from "../../src/core/Ids"
import { JournalWriter, layer as writerLayer } from "../../src/core/journal/Writer"

const key = DataKey.make("query:date:{}")
const navigation = NavigationId.make(1)
const start = {
  _tag: "NavigationStarted",
  navigation,
  seq: 1,
  at: 10,
  by: "initial",
  kind: "replace",
  href: "/today",
} as const
const hit = {
  _tag: "CacheHit",
  seq: 2,
  at: 10,
  key,
  route: "today",
  stale: false,
} as const
const end = {
  _tag: "NavigationEnded",
  navigation,
  seq: 3,
  at: 11,
  outcome: "committed",
  screen: "Ready",
} as const
const recording = (...events: ReadonlyArray<Journal.RouterEvent>): Replay.Recording => ({ start: "/today", events })

describe("browser recordings in memory", () => {
  it.effect("keeps only the initial storable answer, using the route codec and remaining freshness", () =>
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const writer = yield* JournalWriter.pipe(
        Effect.provide(writerLayer),
        Effect.provideService(Journal.RouterJournal, journal),
      )
      const answer = {
        data: new Date(1000),
        lifetime: { freshFor: 1000, usableFor: null },
        storable: true,
        keep: true,
        at: 0,
        builtFrom: [],
        source: "cache",
      } as const
      const initial = { name: "date", success: Schema.Date, error: Schema.Never }
      const identity = { route: "today", key }
      yield* writer.write(start)
      yield* TestClock.adjust(100)
      yield* writer.hit(identity, answer, initial)
      yield* writer.write(end)
      yield* writer.hit(identity, answer)
      yield* writer.write(start)
      yield* writer.hit(identity, { ...answer, storable: false }, initial)
      const events = yield* journal.events
      const codec = Schema.fromJsonString(Replay.Recording)
      const saved = Schema.decodeUnknownSync(codec)(Schema.encodeSync(codec)(recording(...events)))
      const hits = saved.events.filter((event) => event._tag === "CacheHit")
      expect(hits.map((event) => event.data)).toEqual([answer.data.toISOString(), undefined, undefined])
      const { activation, hydrate } = yield* Replay.initial(saved, "test")
      expect(activation).toBe("replace")
      expect(hydrate).toEqual({
        identity: "test",
        entries: [
          {
            key,
            query: "date",
            lifetime: { freshFor: 900, usableFor: null },
            result: { _tag: "Success", value: answer.data.toISOString() },
          },
        ],
      })
    }),
  )

  it.effect("rejects an incomplete export before it can borrow a later answer", () =>
    Effect.gen(function* () {
      const later = { ...hit, data: "future", seed: { query: "date", lifetime: { freshFor: 500, usableFor: null } } }
      const missing = yield* Effect.flip(Replay.initial(recording(start, hit, end, later), "test"))
      expect(missing.message).toContain(key)
      const truncated = yield* Effect.flip(Replay.initial(recording({ ...start, by: "user" }, end), "test"))
      expect(truncated.message).toContain("initial navigation")
      const noData = yield* Effect.flip(
        Replay.initial(
          recording(
            start,
            {
              _tag: "LoaderEnded",
              seq: 2,
              at: 11,
              key,
              route: "today",
              outcome: "success",
              millis: 1,
            },
            end,
          ),
          "test",
        ),
      )
      expect(noData.message).toContain(key)
    }),
  )

  it.effect("separates the server clock and answer queue from the client's and consumes answers once", () =>
    Effect.gen(function* () {
      const loaded = {
        _tag: "LoaderEnded",
        seq: 2,
        at: 10,
        route: "today",
        key,
        outcome: "success",
        millis: 0,
      } as const
      const source = recording(
        { ...start, origin: "server", at: -5000, href: "/private", by: "user" },
        { ...loaded, origin: "server", data: "private" },
        start,
        { ...loaded, data: null },
        end,
      )
      expect(Replay.inputsOf(source)).toEqual([])
      expect(Replay.toVitest(source)).not.toContain("private")
      const answers = yield* Replay.RecordedAnswers.pipe(Effect.provide(Replay.answers(source)))
      expect(Option.getOrThrow(answers.next(key)).data).toBeNull()
      expect(answers.next(key)).toEqual(Option.none())
      const missing = yield* Effect.flip(Option.getOrThrow(Option.fromUndefinedOr(answers.missing))(key))
      expect(missing._tag).toEqual("IncompleteRecording")
    }),
  )

  it("compares scopes and screen outcomes while leaving rendering in the diagnostic outline", () => {
    const closed = { _tag: "ScopeChanged", route: "today", seq: 4, at: 12, action: "closed" } as const
    const source = recording(
      start,
      { _tag: "RenderPhaseRecorded", phase: "dom-patch", seq: 2, at: 10, label: "today", millis: 1 },
      end,
    )
    expect(Replay.outline(source.events)).toContain("phase dom-patch today")
    expect(Replay.behavior(source.events)).toEqual(Replay.behavior([start, end]))
    expect(Replay.behavior(source.events)).not.toEqual(Replay.behavior([start, { ...end, screen: "Failed" }]))
    expect(Replay.behavior(source.events)).not.toEqual(Replay.behavior([start, end, closed]))
  })
})
