import { Journal } from "@adeptus/core"
import { Effect, Ref } from "effect"
import { expect, it, vi } from "@effect/vitest"
import { initial, run, type Model } from "../src/cache/client"
import { attemptHeader, issuedHeader, prefix } from "../src/cache/catalog"

it.effect("keeps the successful Fetch if control is offline and keeps correlation out of the model and journal", () =>
  Effect.gen(function* () {
    const sample = { version: 1, station: "North station", signal: -71 }
    const request = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json(sample, { headers: { [issuedHeader]: "2" } }))
      .mockRejectedValueOnce(new Error("offline"))
    vi.stubGlobal("fetch", request)
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()))

    const report = { id: crypto.randomUUID(), version: 1, failed: false, reads: 1, receipt: null }
    const { model, events } = yield* Effect.gen(function* () {
      const journal = yield* Journal.make()
      const state = yield* Ref.make<Model>({ ...initial(), report })
      yield* run(
        {
          value: yield* Ref.get(state),
          set: (value) => Ref.set(state, value),
          update: (change) => Ref.update(state, change),
        },
        "once",
      ).pipe(Effect.provideService(Journal.RouterJournal, journal))
      return { model: yield* Ref.get(state), events: yield* journal.events }
    })

    const [probe, control] = request.mock.calls
    const token = new Headers(probe[1]?.headers).get(attemptHeader)
    expect(token).toBeTruthy()
    expect(probe[0]).toBe(prefix + "/" + report.id + "/browser/no-cache")
    expect(new Headers(control[1]?.headers).get(attemptHeader)).toBe(token)
    expect(control[1]?.cache).toBe("no-store")
    expect(model).toMatchObject({
      error: "",
      busy: false,
      report,
      history: [{ body: sample, status: 200, origin: null, representation: "unobserved" }],
    })
    expect(events).toMatchObject([
      {
        _tag: "HttpReadRecorded",
        route: "cache",
        cacheLayer: "browser",
        fetchStatus: 200,
        originStatus: null,
        representation: "unobserved",
      },
    ])
    expect(JSON.stringify({ model, events })).not.toContain(token)
    expect(JSON.stringify(events)).not.toContain(report.id)
  }),
)
