import { Effect, Schema } from "effect"
import { Journal, NavigationId, RunId, ScreenId } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import * as Headless from "../src/Headless"
import { batchSize, RunBatch, RunPage } from "../src/RunProtocol"
import { createRuns } from "../src/vite/HeadlessRuns"

const options = { url: "http://localhost:5173", runId: "ssr-weather", token: "test-writer", intervalMillis: 60_000 }
const decodeBatch = Schema.decodeUnknownSync(Schema.toCodecJson(RunBatch))
const decodePage = Schema.decodeUnknownSync(Schema.toCodecJson(RunPage))

const cityKey = Store.DataKey.make("private-city")
const loading = (at: number): Journal.RouterEvent => ({
  _tag: "LoaderStarted",
  seq: 0,
  at,
  route: "weather",
  key: cityKey,
})
const sensitive: ReadonlyArray<Journal.RouterEvent> = [
  {
    _tag: "ActionRun",
    seq: 1,
    at: 1,
    run: RunId.make(1),
    route: "weather",
    status: "pending",
    intent: "save",
    href: "/account?token=private-query",
    fields: { password: "private-password" },
    operationId: "private-run-1",
  },
  {
    _tag: "GuardEvaluated",
    seq: 2,
    at: 2,
    route: "weather",
    href: "/private-account",
    outcome: "redirect",
    target: "/private-sign-in",
  },
  {
    _tag: "LoaderEnded",
    seq: 3,
    at: 3,
    route: "weather",
    key: cityKey,
    outcome: "failure",
    millis: 1,
    data: { name: "private-user" },
    error: "private-error",
    cause: [{ kind: "die", message: "private-message", stack: "private-stack" }],
    operationId: "load-3",
    parentIds: ["private-run-1"],
  },
  { _tag: "KeysExpired", seq: 4, at: 4, cause: "explicit", keys: ["private-city", "private-other"] },
  {
    _tag: "RenderPhaseRecorded",
    seq: 0,
    at: 5,
    phase: "dom-patch",
    label: "private-label",
    millis: 2,
    plan: "update",
    patches: 12,
    mutations: 0,
  },
  {
    _tag: "ScreenIdentityRecorded",
    seq: 0,
    at: 6,
    navigation: NavigationId.make(2),
    previousRoute: "weather",
    nextRoute: "weather",
    previousScreenId: ScreenId.make(2),
    screenId: ScreenId.make(3),
    previousKey: cityKey,
    nextKey: Store.DataKey.make("private-other"),
    reason: "key-changed",
  },
  {
    _tag: "ActionRun",
    seq: 5,
    at: 9,
    run: RunId.make(1),
    route: "weather",
    status: "done",
    intent: "save",
    href: "/account?token=private-query",
    operationId: "private-run-1",
    server: { totalMs: 5, phases: [{ phase: "handler", startMs: 1, durationMs: 3.25 }] },
  },
]
const record = (events: ReadonlyArray<Journal.RouterEvent>) =>
  Effect.gen(function* () {
    const journal = yield* Journal.RouterJournal
    expect(journal.enabled).toBe(true)
    for (const event of events) journal.record(event)
    return "rendered"
  })
const postSpy = () => {
  const requests: Array<{ request: Request; payload: unknown }> = []
  const send = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const request = new Request(url, init)
    requests.push({ request, payload: await request.json() })
    return new Response(null, { status: 202 })
  })
  return { requests, send }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("Headless router journal", () => {
  it.effect("distinguishes writers without crypto.randomUUID", () =>
    Effect.gen(function* () {
      vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) })
      const { requests } = postSpy()
      yield* Effect.provide(record([loading(1)]), Headless.layer(options))
      yield* Effect.provide(record([loading(2)]), Headless.layer(options))
      expect(decodeBatch(requests[0].payload).writer).not.toBe(decodeBatch(requests[1].payload).writer)
    }),
  )

  it.effect("defers delivery until scope closure and sends only redacted metadata with bearer authentication", () =>
    Effect.gen(function* () {
      const { requests, send } = postSpy()
      const render = Effect.tap(record(sensitive), () => Effect.sync(() => expect(send).not.toHaveBeenCalled()))
      const result = yield* Effect.provide(render, Headless.layer(options))
      expect(result).toBe("rendered")
      expect(send).toHaveBeenCalledTimes(1)
      const [{ request, payload }] = requests
      expect(request.method).toBe("POST")
      expect(request.redirect).toBe("error")
      expect(request.url).toBe("http://localhost:5173/__adeptus/devtools/runs")
      expect(request.headers.get("authorization")).toBe("Bearer test-writer")
      expect(request.headers.get("content-type")).toBe("application/json")
      expect(JSON.stringify(payload)).not.toMatch(/private-|test-writer/)
      const batch = decodeBatch(payload)
      expect(batch.runId).toBe("ssr-weather")
      expect(batch.dropped).toBe(0)
      expect(batch.events).toHaveLength(sensitive.length)
      expect(batch.events[0]).toMatchObject({ href: "/", operationId: "op-1", fieldsRedacted: true })
      expect(batch.events[2]).toMatchObject({ key: "key-1", outcome: "failure", parentIds: ["op-1"] })
      expect(batch.events[3]).toMatchObject({ keys: ["key-1", "key-2"] })
      expect(batch.events[4]).toMatchObject({ patches: 12, mutations: 0, label: "dom-patch" })
      expect(batch.events[5]).toMatchObject({ previousKey: "key-1", nextKey: "key-2", reason: "key-changed" })
      expect(batch.events[6]).toMatchObject({
        operationId: "op-1",
        server: { totalMs: 5, phases: [{ phase: "handler", startMs: 1, durationMs: 3.25 }] },
      })
      expect(Headless.popoutUrl(options)).toBe("http://localhost:5173/__adeptus/devtools/popout?run=ssr-weather")
      expect(sensitive[2]).toMatchObject({ key: "private-city", error: "private-error" })
    }),
  )

  it.effect("bounds the pending batch, retains the most recent samples, and uses a custom base path", () =>
    Effect.gen(function* () {
      const { requests } = postSpy()
      const custom = { ...options, url: "http://localhost:5173/custom" }
      const events = Array.from({ length: batchSize + 3 }, (_, at) => loading(at))
      yield* Effect.provide(record(events), Headless.layer(custom))
      expect(requests[0].request.url).toBe("http://localhost:5173/custom/runs")
      expect(Headless.popoutUrl(custom)).toBe("http://localhost:5173/custom/popout?run=ssr-weather")
      const batch = decodeBatch(requests[0].payload)
      expect(batch.dropped).toBe(3)
      expect(batch.events).toHaveLength(batchSize)
      expect(batch.events[0].at).toBe(3)
      expect(batch.events.at(-1)?.at).toBe(batchSize + 2)
    }),
  )

  it.effect("keeps transport and reporting failures out of the renderer", () =>
    Effect.gen(function* () {
      const send = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValueOnce(new Error("private-network-error"))
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
      const errors: Array<Headless.DeliveryError> = []
      const layer = Headless.layer({
        ...options,
        onError: (error) => {
          errors.push(error)
          throw new Error("broken reporter")
        },
      })
      for (const batch of [[loading(1)], sensitive]) {
        expect(yield* Effect.provide(record(batch), layer)).toBe("rendered")
      }
      expect(send).toHaveBeenCalledTimes(2)
      expect(errors.map((error) => error._tag)).toEqual(["DevtoolsDeliveryError", "DevtoolsDeliveryError"])
      expect(errors.map((error) => error.dropped)).toEqual([1, sensitive.length])
      expect(errors[0].message).not.toContain("private-network-error")
      expect(errors[1].message).toContain("401")
    }),
  )

  it.live("reports a rejected periodic batch as dropped on the next successful delivery", () =>
    Effect.gen(function* () {
      const { send, requests } = postSpy()
      send.mockResolvedValueOnce(new Response(null, { status: 503 }))
      const onError = vi.fn()
      const render = Effect.gen(function* () {
        yield* record([loading(1), loading(2)])
        yield* Effect.promise(() => vi.waitFor(() => expect(onError).toHaveBeenCalledOnce(), { interval: 10 }))
        yield* record([loading(3)])
      })
      yield* Effect.provide(render, Headless.layer({ ...options, intervalMillis: 25, onError }))
      expect(send).toHaveBeenCalledTimes(2)
      expect(decodeBatch(requests[0].payload)).toMatchObject({ dropped: 2, events: [{ at: 3 }] })
    }),
  )
})

describe("Headless run storage", () => {
  it("rejects missing or wrong credentials, invalid identifiers and malformed batches", () => {
    const runs = createRuns("secret")
    expect(createRuns("").authorized("Bearer ")).toBe(false)
    expect(runs.authorized()).toBe(false)
    expect(runs.authorized("secret")).toBe(false)
    expect(runs.authorized("Bearer secrEt")).toBe(false)
    expect(runs.authorized("Bearer secret")).toBe(true)
    const valid = { runId: "run", writer: "writer", dropped: 0, events: [loading(1)] }
    expect(runs.accept({ ...valid, runId: "../../run" })).toBe(false)
    expect(runs.accept({ ...valid, writer: "" })).toBe(false)
    expect(runs.accept({ ...valid, dropped: -1 })).toBe(false)
    expect(runs.accept({ ...valid, events: [] })).toBe(false)
    expect(runs.accept({ ...valid, events: [{ _tag: "Bogus" }] })).toBe(false)
    expect(runs.accept({ ...valid, events: Array.from({ length: batchSize + 1 }, () => loading(1)) })).toBe(false)
    expect(runs.get(new URLSearchParams()).body).toEqual({ runs: [] })
    expect(runs.get(new URLSearchParams("run=missing")).status).toBe(404)
    expect(runs.get(new URLSearchParams("run=run&cursor=-1")).status).toBe(400)
  })

  it("isolates runs, redacts inbound events again and resets a stale cursor on writer replacement", () => {
    const runs = createRuns("secret", 2)
    const read = (params: string) => decodePage(runs.get(new URLSearchParams(params)).body)
    const batch = { runId: "a", writer: "first", dropped: 2, events: [loading(1), loading(2)] }
    expect(runs.accept(batch)).toBe(true)
    expect(runs.accept({ ...batch, runId: "b", events: sensitive })).toBe(true)
    const first = read("run=a")
    expect(first).toMatchObject({ cursor: 2, truncated: true, writer: "first", dropped: 2 })
    expect(JSON.stringify(read("run=b"))).not.toContain("private-")
    expect(read("run=b").cursor).toBe(sensitive.length)
    expect(runs.accept({ ...batch, events: [loading(3)] })).toBe(true)
    expect(read("run=a&cursor=2&writer=first")).toMatchObject({
      cursor: 3,
      truncated: false,
      dropped: 4,
      events: [{ at: 3, seq: 0 }],
    })
    expect(read("run=a&cursor=3&writer=first").events).toEqual([])
    expect(read("run=a&cursor=0&writer=first")).toMatchObject({
      cursor: 3,
      truncated: true,
      events: [{ at: 2 }, { at: 3 }],
    })
    expect(runs.accept({ ...batch, writer: "next", events: [loading(7)] })).toBe(true)
    expect(read("run=a&cursor=3&writer=first")).toMatchObject({
      writer: "next",
      cursor: 1,
      truncated: true,
      dropped: 2,
      events: [{ at: 7 }],
    })
    expect(read("run=b").writer).toBe("first")
  })

  it("evicts the least recently written run when the in-memory limit is reached", () => {
    const runs = createRuns("secret")
    const put = (runId: string) => runs.accept({ runId, writer: "writer", dropped: 0, events: [loading(1)] })
    for (let i = 0; i < 16; i++) expect(put(`test-${i}`)).toBe(true)
    put("test-0")
    put("test-16")
    expect(runs.get(new URLSearchParams("run=test-0")).status).toBe(200)
    expect(runs.get(new URLSearchParams("run=test-1")).status).toBe(404)
  })
})
