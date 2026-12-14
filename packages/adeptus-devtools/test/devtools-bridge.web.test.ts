// @vitest-environment happy-dom
import { IncomingMessage, ServerResponse } from "node:http"
import { Socket } from "node:net"
import { Effect, Match, Option, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { Inspector, NavigationId } from "@adeptus/core"
import { Dom } from "@adeptus/core/web"
import { Devtools } from "../src"
import * as Bridge from "../src/Bridge"
import { BRIDGE_EVENTS } from "../src/BridgeProtocol"
import { serveTab } from "../src/vite/BridgeHttp"
import { respondMcp } from "../src/vite/BridgeMcp"
import { createBridgeSessions, createBridgeStore, type BridgeSessions } from "../src/vite/BridgeSessions"

const { RouterChaos, RouterInspector } = Inspector
const snapshot = (href: string) => ({ href, screen: "Ready", pending: null, origin: null, levels: [], cache: [], optimistic: [], held: [], rules: [] })
const start = (href: string, at: number, seq = 1) =>
  ({ _tag: "NavigationStarted", seq, at, navigation: 1, href, kind: "push", by: "user" })

const browser = (sessions: BridgeSessions) => {
  const callbacks = new Map<string, (data: unknown) => void>()
  const closed: Array<() => void> = []
  const client = {
    socket: {
      readyState: 1,
      once: (_name: string, callback: () => void) => { closed.push(callback) },
    },
    send: vi.fn((event: string, payload: unknown) => callbacks.get(event)?.(payload)),
  }
  const hot: Bridge.ViteHotLike = {
    send: (event, payload) => sessions.receive(client, event, payload),
    on: (event, callback) => { callbacks.set(event, callback) },
    off: (event) => { callbacks.delete(event) },
  }
  const connect = (tabId: string, href: string) => hot.send(BRIDGE_EVENTS.snapshot, { tabId, payload: snapshot(href) })
  return { hot, client, connect, close: () => closed.forEach((callback) => callback()) }
}

const response = Schema.decodeUnknownSync(Schema.Struct({
  result: Schema.Struct({
    content: Schema.NonEmptyArray(Schema.Struct({ text: Schema.String })),
    isError: Schema.optionalKey(Schema.Boolean),
  }),
}))

const call = (sessions: BridgeSessions, name: string, args: Record<string, unknown> = {}, error = false) => {
  const { result } = response(respondMcp(sessions, { id: 1, method: "tools/call", params: { name, arguments: args } }))
  expect(result.isError ?? false).toBe(error)
  const value: unknown = JSON.parse(result.content[0].text)
  return value
}

describe("Vite bridge sessions", () => {
  it("keeps server timings in both action reports without forwarding form fields from older clients", () => {
    const sessions = createBridgeSessions()
    const app = browser(sessions)
    app.connect("editor", "/edit")
    const action = { _tag: "ActionRun", run: 1, href: "/edit", route: "edit", intent: "save", operationId: "submit" }
    const server = { totalMs: 2, phases: [{ phase: "validation", startMs: 0, durationMs: 1 }] }
    const pending = { ...action, seq: 1, at: 1, status: "pending", fields: { password: "secret" } }
    const done = { ...action, seq: 2, at: 11, status: "error", server: { ...server, payload: "secret" } }
    for (const payload of [pending, done]) app.hot.send(BRIDGE_EVENTS.event, { tabId: "editor", payload })
    for (const result of [call(sessions, "get_trace"), call(sessions, "get_chain", { operationId: "submit" })]) {
      expect(result).toMatchObject({ events: [{ status: "pending", fieldsRedacted: true }, { status: "error", server }] })
      expect(JSON.stringify(result)).not.toMatch(/password|secret/)
    }
  })

  it("marks omitted form inputs in the recording and warns in the exported Vitest file", async () => {
    const store = createBridgeStore()
    store.pushEvent({
      _tag: "ActionRun", seq: 1, at: 0, run: 1, href: "/edit", route: "edit",
      intent: "save", status: "pending", fields: { password: "secret" },
    })
    expect(store.getRecording().events[0]).toMatchObject({ status: "pending", fieldsRedacted: true })
    const request = new IncomingMessage(new Socket())
    const response = new ServerResponse(request)
    const end = vi.spyOn(response, "end")
    await serveTab(request, response, "GET /test", new URLSearchParams(), { tabId: "editor", store, dispatch: () => false })
    expect(response.getHeader("cache-control")).toBe("no-store")
    const code = String(end.mock.calls[0]?.[0])
    expect(code).toContain('"fieldsRedacted": true')
    expect(code).toContain("DevTools removed form inputs")
    expect(code).not.toMatch(/password|secret/)
  })

  it("Vite dev bridge forwards events, snapshots, and remote commands cleanly", async () => {
    const store = createBridgeStore({ maxEvents: 100 })
    const listeners = new Map<string, (data: unknown) => void>()
    const hot: Bridge.ViteHotLike = {
      send: (event, data) => {
        Match.value(event).pipe(
          Match.when(BRIDGE_EVENTS.event, () => store.pushEvent(data)),
          Match.when(BRIDGE_EVENTS.snapshot, () => store.setSnapshot(data)),
          Match.orElse(() => undefined),
        )
      },
      on: (event, cb) => { listeners.set(event, cb) },
      off: (event) => { listeners.delete(event) },
    }

    const invalidated: Array<ReadonlyArray<string>> = []
    const chaos = Effect.runSync(Inspector.makeChaos)
    const handle: Inspector.RouterHandle = {
      invalidate: (keys) => Effect.sync(() => { invalidated.push(keys) }),
      navigate: () => Effect.void,
      reload: Effect.void,
      chaos,
      inspect: Effect.succeed({
        href: "/dashboard",
        screen: "Ready", pending: null, origin: null,
        levels: [],
        cache: [],
        optimistic: [],
        held: [],
        rules: [],
      }),
    }

    const bridge = Bridge.attach(hot, (use) => { Effect.runSync(use(handle)) })
    bridge.sendEvent({ _tag: "NavigationStarted", seq: 1, at: 50, navigation: NavigationId.make(1), href: "/dashboard", kind: "push", by: "user" })
    bridge.pushSnapshot()

    expect(store.getEvents()).toHaveLength(1)
    expect(store.getSnapshot()?.href).toBe("/dashboard")
    expect(store.getRecording().start).toBe("/dashboard")

    // Simulate CLI/agent sending a remote command over Vite WS
    listeners.get(BRIDGE_EVENTS.command)?.({ _tag: "Invalidate", keys: ["base"] })
    expect(invalidated).toEqual([["base"]])

    listeners.get(BRIDGE_EVENTS.command)?.({
      _tag: "SetChaosRule",
      rule: { id: "r1", target: "loader", match: "dashboard", delayMillis: 500 },
    })
    expect(Effect.runSync(chaos.rules)).toHaveLength(1)

    bridge.dispose()
  })

  it("keeps late delivery policy and server duration in both MCP reports without inflating the client span", () => {
    const sessions = createBridgeSessions()
    const app = browser(sessions)
    app.connect("orbit", "/streaming")
    const late = { _tag: "LateEntrySettled", key: "query:orbit/spectrum:{}", query: "orbit/spectrum" }
    const omitted = { ...late, seq: 1, at: 80, outcome: "omitted", reason: "no-store", serverMillis: 260, millis: 7 }
    const once = { ...late, seq: 2, at: 82, outcome: "arrived", once: true, serverMillis: 0, millis: 1 }
    for (const payload of [omitted, once]) app.hot.send(BRIDGE_EVENTS.event, { tabId: "orbit", payload })
    expect(call(sessions, "get_hydration_report")).toMatchObject({ hydration: [omitted, once] })
    expect(call(sessions, "get_trace")).toMatchObject({
      events: [omitted, once],
      trace: {
        spans: [
          { durationMs: 7, tone: "neutral", chips: expect.arrayContaining([{ text: "no-store" }, { text: "SSR 260ms" }]) },
          { durationMs: 1, tone: "good", chips: expect.arrayContaining([{ text: "once" }, { text: "SSR 0ms" }]) },
        ],
      },
    })
  })

  it("isolates journals, snapshots and command targets even after duplicating sessionStorage", () => {
    const sessions = createBridgeSessions()
    const a = browser(sessions)
    const b = browser(sessions)
    call(sessions, "navigate", { href: "/" }, true)
    a.connect("shared", "/a")
    b.connect("shared", "/b")
    const other = sessions.listTabs().find((tab) => tab.href === "/b")?.tabId
    expect(other).toBeDefined()
    expect(other).not.toBe("shared")
    expect(call(sessions, "list_tabs")).toEqual({ tabs: sessions.listTabs() })
    a.hot.send(BRIDGE_EVENTS.event, { tabId: "shared", payload: start("/a", 1) })
    b.hot.send(BRIDGE_EVENTS.event, { tabId: "shared", payload: start("/b", 2) })
    expect(call(sessions, "get_trace", { tabId: other })).toMatchObject({ cursor: 1, events: [start("/b", 2)] })
    expect(call(sessions, "get_snapshot", { tabId: "shared" })).toMatchObject({ snapshot: snapshot("/a") })
    expect(sessions.select()).toMatchObject({ status: 409 })
    call(sessions, "get_trace", {}, true)
    call(sessions, "invalidate", { keys: ["all"] }, true)
    call(sessions, "navigate", { href: "/missing", tabId: "missing" }, true)
    call(sessions, "invalidate", { tabId: other, keys: [1] }, true)
    call(sessions, "set_chaos_rule", { tabId: other, match: "*" }, true)
    call(sessions, "set_chaos_rule", { tabId: other, match: "*", delayMillis: -1 }, true)
    expect(a.client.send).not.toHaveBeenCalled()
    expect(b.client.send).not.toHaveBeenCalled()
    expect(call(sessions, "navigate", { href: "/target", tabId: other })).toEqual({
      status: "dispatched", command: "Navigate", tabId: other,
    })
    expect(a.client.send).not.toHaveBeenCalled()
    expect(b.client.send).toHaveBeenCalledWith(BRIDGE_EVENTS.command, {
      tabId: "shared", payload: { _tag: "Navigate", href: "/target" },
    })
    b.close()
    expect(call(sessions, "get_trace")).toMatchObject({ tabId: "shared", events: [start("/a", 1)] })
    a.client.socket.readyState = 3
    call(sessions, "invalidate", { keys: ["all"] }, true)
    expect(a.client.send).not.toHaveBeenCalled()
    a.close()
    expect(sessions.listTabs()).toEqual([])
  })

  it("preserves unframed single-tab clients and measures only the latest navigation to commit", () => {
    const sessions = createBridgeSessions()
    const { hot, client } = browser(sessions)
    hot.send(BRIDGE_EVENTS.snapshot, snapshot("/old"))
    expect(call(sessions, "get_bottleneck")).toMatchObject({ totalMs: null })
    call(sessions, "invalidate", { keys: ["cache"] })
    expect(client.send).toHaveBeenCalledWith(BRIDGE_EVENTS.command, { _tag: "Invalidate", keys: ["cache"] })
    const events = [
      { ...start("/old", 0), origin: "server" },
      { _tag: "NavigationEnded", seq: 2, at: 8000, navigation: 1, outcome: "committed", origin: "server" },
      start("/new", 90000),
      { _tag: "LoaderStarted", seq: 2, at: 90001, route: "fast", key: "fast" },
      { _tag: "LoaderEnded", seq: 3, at: 90006, route: "fast", key: "fast", outcome: "success", millis: 5 },
      { _tag: "RouterPhaseRecorded", seq: 0, at: 90008, phase: "views-queue", fiberId: 22, navigation: 1, millis: 7 },
      { _tag: "NavigationEnded", seq: 4, at: 90010, navigation: 1, outcome: "committed" },
      { _tag: "LoaderEnded", seq: 5, at: 150000, route: "idle", key: "idle", outcome: "success", millis: 50000 },
      start("/in-progress", 190000, 6),
    ]
    for (const event of events) hot.send(BRIDGE_EVENTS.event, event)
    expect(call(sessions, "get_bottleneck")).toMatchObject({
      href: "/new", totalMs: 10, bottleneck: { label: "fast", millis: 5, pct: 50 },
      longestRouterPhase: { phase: "views-queue", fiberId: 22, millis: 7 },
      gaps: [{ startMs: 0, durationMs: 1 }, { startMs: 8, durationMs: 2 }],
    })
    expect(call(sessions, "get_trace", { cursor: 2, limit: 1 })).toMatchObject({ cursor: 3, events: [start("/new", 90000)] })
  })

  it("pages by arrival across SSR/client seq resets, zero seq, eviction and clear", () => {
    const store = createBridgeStore({ maxEvents: 3 })
    const synthetic = { _tag: "HydrationDecided", seq: 0, at: 2, render: "a", href: "/", adopted: true, reason: "adopted", entries: 2, pending: 0 }
    store.pushEvent({ ...start("/", 0, 99), origin: "server" })
    store.pushEvent({ invalid: true })
    store.pushEvent(synthetic)
    store.pushEvent(start("/b", 3))
    expect(store.readJournal(1, 1)).toEqual({ cursor: 2, truncated: false, events: [synthetic] })
    expect(store.getEvents(10)).toEqual([{ ...start("/", 0, 99), origin: "server" }])
    store.pushEvent(start("/c", 4, 2))
    expect(store.readJournal(0, 1)).toEqual({ cursor: 2, truncated: true, events: [synthetic] })
    expect(store.readJournal(2)).toEqual({ cursor: 4, truncated: false, events: [start("/b", 3), start("/c", 4, 2)] })
    store.clear()
    store.pushEvent(synthetic)
    expect(store.readJournal(4)).toEqual({ cursor: 5, truncated: false, events: [synthetic] })
    expect(store.getRecording().events).toEqual([synthetic])
  })

  it("synchronizes a live Lab with MCP rule changes in both directions and unregisters on teardown", async () => {
    const sessions = createBridgeSessions()
    const { hot, client } = browser(sessions)
    await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const inspector = yield* RouterInspector
      const chaos = yield* RouterChaos
      const navigate = vi.fn(() => Effect.void)
      yield* inspector.attach({
        chaos,
        inspect: Effect.map(chaos.rules, (rules) => ({ ...snapshot("/lab"), rules })),
        navigate,
        invalidate: () => Effect.void,
        reload: Effect.void,
      })
      const root = Option.getOrThrow(Option.fromNullishOr(document.querySelector("[data-adeptus-devtools]")?.shadowRoot))
      const click = (label: string) => {
        const button = Array.from(root.querySelectorAll("button")).find((item) => item.textContent?.startsWith(label))
        Option.getOrThrow(Option.fromUndefinedOr(button)).click()
      }
      yield* Effect.promise(() => vi.waitFor(() => expect(sessions.listTabs()).toHaveLength(1)))
      click("Lab")
      client.send(BRIDGE_EVENTS.command, { tabId: "foreign", payload: { _tag: "Navigate", href: "/other" } })
      expect(navigate).not.toHaveBeenCalled()
      call(sessions, "set_chaos_rule", { match: "my-route", delayMillis: 100 })
      yield* Effect.promise(() => vi.waitFor(() => expect(root.textContent).toContain("my-route")))
      expect(call(sessions, "get_snapshot")).toMatchObject({ snapshot: { rules: [{ match: "my-route" }] } })
      click("Clear all")
      yield* Effect.promise(() => vi.waitFor(() =>
        expect(call(sessions, "get_snapshot")).toMatchObject({ snapshot: { rules: [] } })))
      click("Fast 3G")
      yield* Effect.promise(() => vi.waitFor(() => expect(sessions.store.getSnapshot()?.rules).toHaveLength(1)))
      call(sessions, "clear_chaos_rules")
      yield* Effect.promise(() => vi.waitFor(() => expect(root.textContent).not.toContain("Clear all")))
      expect(yield* chaos.rules).toEqual([])
    }).pipe(
      Effect.provide(Devtools.layer({ bridge: hot, open: true, channel: false })),
      Effect.provideService(Dom, { document, base: () => new URL("https://test.local/") }),
    )))
    expect(sessions.listTabs()).toEqual([])
  })
})
