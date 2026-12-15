import { Journal } from "@adeptus/core"
import { Effect, Schema } from "effect"
import { expect, it, vi } from "vitest"
import * as Http from "../src/Http"
import { makeMetadata } from "../src/Metadata"

const sample: Journal.HttpObservation = {
  route: "lab",
  cacheLayer: "browser",
  fetchStatus: 200,
  originStatus: 304,
  representation: "reused",
}

it("records validated response evidence without copying the adapter's private data or accepting a forged envelope", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const richer = {
        ...sample,
        seq: 57,
        _tag: "CacheHit",
        token: "private",
        url: "/secret",
        headers: { etag: "opaque" },
      }
      yield* Effect.gen(function* () {
        yield* Http.record(richer)
        yield* Http.record({ ...sample, fetchStatus: 0 })
        yield* Http.record({ ...sample, originStatus: 600 })
        yield* Http.record({ ...sample, fetchStatus: 201.5 })
        yield* Http.record({ ...sample, originStatus: null, representation: "unobserved" })
      }).pipe(Effect.provideService(Journal.RouterJournal, journal))
      const events = yield* journal.events
      const envelope = { _tag: "HttpReadRecorded", seq: 0, at: expect.any(Number) }
      expect(events).toEqual([
        { ...sample, ...envelope },
        { ...sample, ...envelope, originStatus: null, representation: "unobserved" },
      ])
      expect(events.every(Schema.is(Journal.RouterEvent))).toBe(true)
      expect(events.map(makeMetadata())).toEqual(events)
      const record = vi.fn()
      yield* Http.record(sample).pipe(Effect.provideService(Journal.RouterJournal, { enabled: false, record }))
      expect(record).not.toHaveBeenCalled()
    }),
  ))
