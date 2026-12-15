// @vitest-environment happy-dom
import { Effect, Match, Option } from "effect"
import { Journal, NavigationId, RouteId, RunId, ScreenId } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import { Dom } from "@adeptus/core/web"
import { describe, expect, it, vi } from "vitest"
import * as Devtools from "../src/Devtools"
import * as WebMcp from "../src/WebMcp"

const harness = () => {
  const tools = new Map<string, WebMcp.Tool>()
  const signals = new Set<AbortSignal>()
  const registerTool = vi.fn((tool: WebMcp.Tool, { signal }: { signal: AbortSignal }) => {
    tools.set(tool.name, tool)
    signals.add(signal)
  })
  const get = (name: string) => Option.getOrThrow(Option.fromUndefinedOr(tools.get(name)))
  return { registerTool, tools, signals, get }
}

const record = (journal: Journal.RouterJournal) => {
  journal.record({
    _tag: "NavigationStarted",
    at: 1,
    seq: 1,
    href: "/account/private?name=Alice",
    by: "user",
    kind: "push",
    navigation: NavigationId.make(1),
  })
  journal.record({
    _tag: "LoaderEnded",
    at: 2,
    seq: 2,
    route: RouteId.make("account"),
    key: Store.DataKey.make("query:secret"),
    outcome: "failure",
    millis: 1,
    cause: [{ kind: "fail", tag: "Secret", message: "Alice" }],
  })
}

describe("WebMCP", () => {
  it("requires explicit opt-in, exposes only redacted reads and closes with the layer", async () => {
    const host = harness()
    Object.defineProperty(document, "modelContext", { value: host, configurable: true })
    const run = (webMcp?: boolean) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const journal = yield* Journal.RouterJournal
          record(journal)
          yield* Effect.when(
            Effect.gen(function* () {
              expect([...host.tools.keys()].sort()).toEqual([
                "get_bottleneck",
                "get_chain",
                "get_hydration_report",
                "get_trace",
              ])
              const trace = host.get("get_trace")
              expect(trace.annotations).toMatchObject({ debugging: true, readOnlyHint: true })
              const result = yield* Effect.promise(() => trace.execute())
              expect(result).toMatchObject({ cursor: 2, count: 2, events: [{ href: "/" }, { key: "key-1" }] })
              expect(JSON.stringify(result)).not.toMatch(/secret|Alice|private/i)
              expect(yield* Effect.promise(() => trace.execute({ limit: -1 }))).toHaveProperty("error")
            }),
            Effect.succeed(webMcp === true),
          )
        }).pipe(
          Effect.provide(Devtools.layer({ webMcp, channel: false })),
          Effect.provideService(Dom, { document, base: () => new URL("https://example.test/") }),
        ),
      )
    try {
      await run()
      expect(host.registerTool).not.toHaveBeenCalled()
      await run(true)
      expect(host.signals.size).toBe(1)
      for (const signal of host.signals) expect(signal.aborted).toBe(true)
      expect(await host.get("get_trace").execute()).toHaveProperty("error")
    } finally {
      Reflect.deleteProperty(document, "modelContext")
    }
  })

  it("keeps the action timing and its operation alias without parameters or extra span data", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const host = harness()
          const owner = document.implementation.createHTMLDocument()
          Object.defineProperty(owner, "modelContext", { value: host })
          const journal = yield* WebMcp.makeJournal(owner)
          const action = {
            _tag: "ActionRun",
            run: RunId.make(7),
            href: "/edit?token=private",
            route: "edit",
            intent: "save",
            operationId: "private-operation",
          } as const
          const phase = { phase: "database", startMs: 1, durationMs: 2 } as const
          const server = { totalMs: 4, phases: [{ ...phase, sql: "private-query" }], payload: "private-result" }
          journal.record({ ...action, seq: 1, at: 1, status: "pending", fields: { password: "private-password" } })
          journal.record({ ...action, seq: 2, at: 15, status: "done", server })
          expect((yield* journal.events)[0]).not.toHaveProperty("fields")
          const trace = yield* Effect.promise(() => host.get("get_trace").execute())
          const chain = yield* Effect.promise(() => host.get("get_chain").execute({ operationId: "op-1" }))
          for (const result of [trace, chain]) {
            expect(result).toMatchObject({
              events: [
                { status: "pending", fieldsRedacted: true },
                { status: "done", server: { totalMs: 4, phases: [phase] } },
              ],
            })
            expect(JSON.stringify(result)).not.toMatch(/private|password|sql/)
          }
        }),
      ),
    ))

  it("shares page key aliases with reads and retains absent keys in both events and spans", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const host = harness()
          const owner = document.implementation.createHTMLDocument()
          Object.defineProperty(owner, "modelContext", { value: host })
          const journal = yield* WebMcp.makeJournal(owner)
          const route = "account"
          const key = Store.DataKey.make("private-input")
          const sample: typeof Journal.ScreenIdentityRecorded.Type = {
            _tag: "ScreenIdentityRecorded",
            seq: 0,
            at: 2,
            navigation: NavigationId.make(1),
            previousScreenId: ScreenId.make(1),
            screenId: ScreenId.make(2),
            reason: "initial",
            previousRoute: route,
            nextRoute: route,
            previousKey: null,
            nextKey: key,
          }
          journal.record({ _tag: "CacheHit", seq: 1, at: 1, route, key, stale: false })
          journal.record(sample)
          journal.record({
            ...sample,
            at: 3,
            navigation: NavigationId.make(2),
            reason: "reused",
            previousScreenId: sample.screenId,
            previousKey: key,
          })
          journal.record({
            ...sample,
            at: 4,
            navigation: NavigationId.make(3),
            reason: "not-found",
            previousScreenId: sample.screenId,
            screenId: ScreenId.make(3),
            previousKey: key,
            nextKey: null,
            nextRoute: null,
          })
          const result = yield* Effect.promise(() => host.get("get_trace").execute())
          const events = [
            { key: "key-1" },
            { previousKey: null, nextKey: "key-1", reason: "initial" },
            { previousKey: "key-1", nextKey: "key-1", reason: "reused" },
            { previousKey: "key-1", nextKey: null, nextRoute: null },
          ]
          expect(result).toMatchObject({ events, spans: events.map((_, index) => ({ events: [index] })) })
          expect(JSON.stringify(result)).not.toContain(key)
        }),
      ),
    ))

  it("keeps live transport metrics while redacting operation ids and extra payloads", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const host = harness()
          const owner = document.implementation.createHTMLDocument()
          Object.defineProperty(owner, "modelContext", { value: host })
          const journal = yield* WebMcp.makeJournal(owner)
          const sample = {
            _tag: "TransportRecorded",
            seq: 0,
            at: 100,
            route: "control",
            scopeId: 7,
            channelId: 2,
            attempt: 2,
            transport: "sse",
            phase: "activity",
            messages: 5,
            replayed: 1,
            firstSequence: 2,
            lastSequence: 6,
            elapsedMs: 1000,
          } as const
          const packet = { ...sample, operationId: "secret", parentIds: ["private"], payload: "Alice" }
          journal.record(packet)
          const result = yield* Effect.promise(() => host.get("get_trace").execute())
          expect(result).toMatchObject({
            events: [{ ...sample, operationId: "op-1", parentIds: ["op-2"] }],
            spans: [{ kind: "transport", label: "SSE #2", events: [0], durationMs: 0 }],
          })
          expect(JSON.stringify(result)).not.toMatch(/secret|private|Alice/)
        }),
      ),
    ))

  it("uses isolated cursors and aliases across documents, including after ring eviction", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fresh = () => {
            const host = harness()
            const owner = document.implementation.createHTMLDocument()
            Object.defineProperty(owner, "modelContext", { value: host })
            return { host, journal: WebMcp.makeJournal(owner, { size: 2 }) }
          }
          const first = fresh()
          const second = fresh()
          const a = yield* first.journal
          const b = yield* second.journal
          record(a)
          record(b)
          const page = (host: ReturnType<typeof harness>, cursor: number) =>
            Effect.promise(() => host.get("get_trace").execute({ cursor, limit: 1 }))
          expect(yield* page(first.host, 1)).toMatchObject({ cursor: 2, events: [{ key: "key-1" }] })
          a.record({ _tag: "KeysExpired", seq: 0, at: 3, cause: "explicit", keys: ["other"] })
          expect(yield* page(first.host, 0)).toMatchObject({ cursor: 2, truncated: true })
          expect(yield* page(first.host, 2)).toMatchObject({ cursor: 3, events: [{ keys: ["key-2"] }] })
          expect(yield* page(second.host, 1)).toMatchObject({ cursor: 2, events: [{ key: "key-1" }] })
        }),
      ),
    )
  })

  it("falls back to navigator, handles late registration, and never removes conflicting tools", async () => {
    const unregisterTool = vi.fn()
    let finish = () => {}
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const registerTool = vi.fn(({ name }: WebMcp.Tool) =>
      Match.value(name).pipe(
        Match.when("get_chain", () => {
          throw new Error("duplicate")
        }),
        Match.when("get_trace", () => pending),
        Match.when("get_bottleneck", () => Promise.reject(new Error("blocked"))),
        Match.orElse(() => undefined),
      ),
    )
    const navigator = document.defaultView?.navigator
    const legacy = Option.getOrThrow(Option.fromUndefinedOr(navigator))
    Object.defineProperty(legacy, "modelContext", { value: { registerTool, unregisterTool }, configurable: true })
    try {
      await Effect.runPromise(Effect.scoped(WebMcp.makeJournal(document)))
      expect(registerTool).toHaveBeenCalledTimes(4)
      expect(unregisterTool.mock.calls).toEqual([["get_hydration_report"]])
      finish()
      await vi.waitFor(() => expect(unregisterTool.mock.calls).toEqual([["get_hydration_report"], ["get_trace"]]))
    } finally {
      finish()
      Reflect.deleteProperty(legacy, "modelContext")
    }
  })

  it("keeps recording normally when a document cannot expose modelContext", async () => {
    const owner = document.implementation.createHTMLDocument()
    Object.defineProperty(owner, "modelContext", {
      get: () => {
        throw new Error("restricted")
      },
    })
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const journal = yield* WebMcp.makeJournal(owner)
          record(journal)
          expect(yield* journal.events).toHaveLength(2)
        }),
      ),
    )
  })
})
