// @vitest-environment happy-dom
import { IncomingMessage, ServerResponse } from "node:http"
import { Socket } from "node:net"
import { Effect, Logger, Match, Option } from "effect"
import { describe, expect, it, vi } from "@effect/vitest"
import { Inspector, NavigationId } from "@adeptus/core"
import { Dom } from "@adeptus/core/web"
import * as Devtools from "../src/Devtools"
import * as Bridge from "../src/Bridge"
import * as Commands from "../src/Commands"
import { BRIDGE_EVENTS, BRIDGE_PATHS } from "../src/BridgeProtocol"
import { bridgeHandler, maxBody } from "../src/vite/BridgeHttp"
import { createBridgeSessions, createBridgeStore, type BridgeSessions } from "../src/vite/BridgeSessions"
import { connect } from "./support/mcp"
import { browserContext } from "./support/browserContext"

const { RouterChaos, RouterInspector } = Inspector
const snapshot = (href: string) => ({
  href,
  screen: "Ready",
  pending: null,
  origin: null,
  levels: [],
  cache: [],
  optimistic: [],
  held: [],
  rules: [],
})
const start = (href: string, at: number, seq = 1) => ({
  _tag: "NavigationStarted",
  seq,
  at,
  navigation: 1,
  href,
  kind: "push",
  by: "user",
})

const browser = (sessions: BridgeSessions) => {
  const callbacks = new Map<string, (data: unknown) => void>()
  const closed: Array<() => void> = []
  const client = {
    socket: {
      readyState: 1,
      once: (_name: string, callback: () => void) => {
        closed.push(callback)
      },
    },
    send: vi.fn((event: string, payload: unknown) => callbacks.get(event)?.(payload)),
  }
  const hot: Bridge.ViteHotLike = {
    send: (event, payload) => sessions.receive(client, event, payload),
    on: (event, callback) => {
      callbacks.set(event, callback)
    },
    off: (event) => {
      callbacks.delete(event)
    },
  }
  const connect = (tabId: string, href: string) => hot.send(BRIDGE_EVENTS.snapshot, { tabId, payload: snapshot(href) })
  return { hot, client, connect, close: () => closed.forEach((callback) => callback()) }
}

const clients = new WeakMap<BridgeSessions, ReturnType<typeof connect>>()
const client = (sessions: BridgeSessions) => {
  const known = clients.get(sessions)
  if (known) return known
  const made = connect(sessions)
  clients.set(sessions, made)
  return made
}

const call = async (sessions: BridgeSessions, name: string, args: Record<string, unknown> = {}, error = false) =>
  (await client(sessions)).call(name, args, error)

describe("Vite bridge sessions", () => {
  it.each([true, false])(
    "reports SSE rules and held connections independently (clear first: %s)",
    async (clearFirst) => {
      const sessions = createBridgeSessions()
      const app = browser(sessions)
      const streamId = crypto.randomUUID()
      const routerRule = { target: "loader", match: "home", id: "local", hold: true }
      const refresh = () =>
        app.hot.send(BRIDGE_EVENTS.snapshot, {
          tabId: "a",
          streamId,
          payload: { ...snapshot("/"), rules: [routerRule] },
        })
      refresh()
      app.hot.on(BRIDGE_EVENTS.command, refresh)
      const rule = { target: "sse", match: "/api/turns/:id/events", hold: true }
      const installed = await call(sessions, "set_chaos_rule", rule)
      const next = vi.fn()
      sessions
        .streams(streamId)
        ?.open(
          "private-token",
          "/api/turns/private/events",
          new ServerResponse(new IncomingMessage(new Socket())),
          next,
        )
      const read = () => call(sessions, "get_snapshot")
      const before = await read()
      const rules = [routerRule, { ...rule, id: expect.any(String) }]
      const held = [{ target: "sse", match: rule.match, id: expect.any(String), startedAt: expect.any(Number) }]
      expect(before).toMatchObject({ fresh: true, snapshot: { rules, held } })
      expect(JSON.stringify(before)).not.toContain("private")
      expect(installed).toMatchObject({ ruleId: expect.any(String) })
      await call(sessions, clearFirst ? "clear_chaos_rules" : "release_all_held")
      expect(await read()).toMatchObject({
        snapshot: { rules: clearFirst ? [routerRule] : rules, held: clearFirst ? held : [] },
      })
      await call(sessions, clearFirst ? "release_all_held" : "clear_chaos_rules")
      expect(await read()).toMatchObject({ snapshot: { rules: [routerRule], held: [] } })
      expect(next).toHaveBeenCalledOnce()
      app.close()
    },
  )

  it("routes SSE chaos to the selected socket without sending a router rule", async () => {
    const sessions = createBridgeSessions()
    const app = browser(sessions)
    app.hot.send(BRIDGE_EVENTS.snapshot, { tabId: "a", streamId: crypto.randomUUID(), payload: snapshot("/") })
    const rule = { target: "sse", match: "/api/turns/:id/events" }
    expect(await call(sessions, "set_chaos_rule", { ...rule, hold: true })).toMatchObject({ tabId: "a" })
    expect(await call(sessions, "set_chaos_rule", { ...rule, drop: true, failNextReconnect: 502 })).toMatchObject({
      dropped: 0,
    })
    await call(sessions, "set_chaos_rule", { ...rule, drop: true, failNextReconnect: 200 }, true)
    await call(sessions, "set_chaos_rule", { match: "*", drop: true }, true)
    expect(app.client.send).not.toHaveBeenCalled()
  })

  it("round-trips unbounded cache lifetimes through MCP traces and causal chains", async () => {
    const sessions = createBridgeSessions()
    const app = browser(sessions)
    app.connect("catalog", "/")
    const payload = {
      _tag: "CacheHit",
      seq: 1,
      at: 1,
      operationId: "read",
      key: "items",
      route: "catalog",
      stale: false,
      data: [],
      seed: { query: "items", lifetime: { freshFor: null, usableFor: null } },
    }
    app.hot.send(BRIDGE_EVENTS.event, { tabId: "catalog", payload })
    for (const result of [
      await call(sessions, "get_trace"),
      await call(sessions, "get_chain", { operationId: "read" }),
    ]) {
      expect(result).toMatchObject({ events: [payload] })
    }
  })

  it("keeps server timings in both action reports without forwarding form fields from older clients", async () => {
    const sessions = createBridgeSessions()
    const app = browser(sessions)
    app.connect("editor", "/edit")
    const action = { _tag: "ActionRun", run: 1, href: "/edit", route: "edit", intent: "save", operationId: "submit" }
    const server = { totalMs: 2, phases: [{ phase: "validation", startMs: 0, durationMs: 1 }] }
    const pending = { ...action, seq: 1, at: 1, status: "pending", fields: { password: "secret" } }
    const done = { ...action, seq: 2, at: 11, status: "error", server: { ...server, payload: "secret" } }
    for (const payload of [pending, done]) app.hot.send(BRIDGE_EVENTS.event, { tabId: "editor", payload })
    for (const result of [
      await call(sessions, "get_trace"),
      await call(sessions, "get_chain", { operationId: "submit" }),
    ]) {
      expect(result).toMatchObject({
        events: [
          { status: "pending", fieldsRedacted: true },
          { status: "error", server },
        ],
      })
      expect(JSON.stringify(result)).not.toMatch(/password|secret/)
    }
  })

  it("marks omitted form inputs in the recording and warns in the exported Vitest file", async () => {
    const store = createBridgeStore()
    store.pushEvent({
      _tag: "ActionRun",
      seq: 1,
      at: 0,
      run: 1,
      href: "/edit",
      route: "edit",
      intent: "save",
      status: "pending",
      fields: { password: "secret" },
    })
    expect(store.getRecording().events[0]).toMatchObject({ status: "pending", fieldsRedacted: true })
    const sessions = createBridgeSessions()
    const app = browser(sessions)
    app.connect("editor", "/edit")
    app.hot.send(BRIDGE_EVENTS.event, {
      tabId: "editor",
      payload: {
        _tag: "ActionRun",
        seq: 1,
        at: 0,
        run: 1,
        href: "/edit",
        route: "edit",
        intent: "save",
        status: "pending",
        fields: { password: "secret" },
      },
    })
    const { handler, dispose } = bridgeHandler({ sessions, runs: Option.none(), popoutPage: Effect.succeed })
    const response = await handler(new Request(`http://localhost${BRIDGE_PATHS.devtools}/test?tabId=editor`))
    await dispose()
    expect(response.headers.get("cache-control")).toBe("no-store")
    const code = await response.text()
    expect(code).toContain('"fieldsRedacted": true')
    expect(code).toContain("DevTools removed form inputs")
    expect(code).not.toMatch(/password|secret/)
  })

  it.effect("Vite dev bridge forwards events, snapshots, and remote commands cleanly", () =>
    Effect.gen(function* () {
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
        on: (event, cb) => {
          listeners.set(event, cb)
        },
        off: (event) => {
          listeners.delete(event)
        },
      }

      const invalidated: Array<ReadonlyArray<string>> = []
      const chaos = yield* Inspector.makeChaos
      const handle: Inspector.RouterHandle = {
        invalidate: (keys) =>
          Effect.sync(() => {
            invalidated.push(keys)
          }),
        navigate: () => Effect.void,
        reload: Effect.void,
        chaos,
        inspect: Effect.succeed({
          href: "/dashboard",
          screen: "Ready",
          pending: null,
          origin: null,
          levels: [],
          cache: [],
          optimistic: [],
          held: [],
          rules: [],
        }),
      }

      const bridge = Bridge.attach(
        hot,
        (use) => {
          Effect.runSync(use(handle))
        },
        Commands.noTools,
      )
      bridge.sendEvent({
        _tag: "NavigationStarted",
        seq: 1,
        at: 50,
        navigation: NavigationId.make(1),
        href: "/dashboard",
        kind: "push",
        by: "user",
      })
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
      expect(yield* chaos.rules).toHaveLength(1)

      bridge.dispose()
    }),
  )

  it("keeps late delivery policy and server duration in both MCP reports without inflating the client span", async () => {
    const sessions = createBridgeSessions()
    const app = browser(sessions)
    app.connect("orbit", "/streaming")
    const late = { _tag: "LateEntrySettled", key: "query:orbit/spectrum:{}", query: "orbit/spectrum" }
    const omitted = { ...late, seq: 1, at: 80, outcome: "omitted", reason: "no-store", serverMillis: 260, millis: 7 }
    const once = { ...late, seq: 2, at: 82, outcome: "arrived", once: true, serverMillis: 0, millis: 1 }
    for (const payload of [omitted, once]) app.hot.send(BRIDGE_EVENTS.event, { tabId: "orbit", payload })
    expect(await call(sessions, "get_hydration_report")).toMatchObject({ hydration: [omitted, once] })
    expect(await call(sessions, "get_trace")).toMatchObject({
      events: [omitted, once],
      spans: [
        { durationMs: 7, tone: "neutral", chips: expect.arrayContaining(["no-store", "SSR 260ms"]), events: [0] },
        { durationMs: 1, tone: "good", chips: expect.arrayContaining(["once", "SSR 0ms"]), events: [1] },
      ],
    })
  })

  it("isolates journals, snapshots and command targets even after duplicating sessionStorage", async () => {
    const sessions = createBridgeSessions()
    const a = browser(sessions)
    const b = browser(sessions)
    await call(sessions, "navigate", { href: "/" }, true)
    a.connect("shared", "/a")
    b.connect("shared", "/b")
    const other = sessions.listTabs().find((tab) => tab.href === "/b")?.tabId
    expect(other).toBeDefined()
    expect(other).not.toBe("shared")
    expect(await call(sessions, "list_tabs")).toEqual({ tabs: sessions.listTabs() })
    a.hot.send(BRIDGE_EVENTS.event, { tabId: "shared", payload: start("/a", 1) })
    b.hot.send(BRIDGE_EVENTS.event, { tabId: "shared", payload: start("/b", 2) })
    expect(await call(sessions, "get_trace", { tabId: other })).toMatchObject({ cursor: 1, events: [start("/b", 2)] })
    expect(sessions.select()).toMatchObject({ status: 409 })
    await call(sessions, "get_trace", {}, true)
    await call(sessions, "invalidate", { keys: ["all"] }, true)
    await call(sessions, "navigate", { href: "/missing", tabId: "missing" }, true)
    await call(sessions, "invalidate", { tabId: other, keys: [1] }, true)
    await call(sessions, "set_chaos_rule", { tabId: other, match: "*" }, true)
    await call(sessions, "set_chaos_rule", { tabId: other, match: "*", delayMillis: -1 }, true)
    expect(a.client.send).not.toHaveBeenCalled()
    expect(b.client.send).not.toHaveBeenCalled()
    // Nothing answers in this fake tab: the navigation is sent, and never seen to end.
    expect(await call(sessions, "navigate", { href: "/target", tabId: other, timeoutMillis: 20 }, true)).toContain(
      "No Navigate navigation ended within 20ms",
    )
    expect(a.client.send).not.toHaveBeenCalled()
    expect(b.client.send).toHaveBeenCalledWith(BRIDGE_EVENTS.command, {
      tabId: "shared",
      payload: { _tag: "Navigate", href: "/target" },
    })
    // A tab that does not answer leaves the last snapshot it sent, marked as such.
    expect(await call(sessions, "get_snapshot", { tabId: "shared", timeoutMillis: 20 })).toMatchObject({
      fresh: false,
      snapshot: snapshot("/a"),
    })
    expect(a.client.send).toHaveBeenCalledWith(BRIDGE_EVENTS.command, {
      tabId: "shared",
      payload: { _tag: "RequestSnapshot" },
    })
    a.client.send.mockClear()
    b.close()
    expect(await call(sessions, "get_trace")).toMatchObject({ tabId: "shared", events: [start("/a", 1)] })
    a.client.socket.readyState = 3
    await call(sessions, "invalidate", { keys: ["all"] }, true)
    expect(a.client.send).not.toHaveBeenCalled()
    a.close()
    expect(sessions.listTabs()).toEqual([])
  })

  it("waits for a navigation to end and for the tab to settle", async () => {
    const sessions = createBridgeSessions()
    const tab = browser(sessions)
    tab.connect("nav", "/")
    let seq = 0
    let navigation = 0
    const event = (payload: Record<string, unknown>) =>
      tab.hot.send(BRIDGE_EVENTS.event, { tabId: "nav", payload: { seq: ++seq, at: seq * 10, ...payload } })
    // A tab that navigates as told, ending each navigation a moment later.
    tab.hot.on(BRIDGE_EVENTS.command, (raw) => {
      const { payload } = raw as { readonly payload: { readonly _tag: string; readonly href?: string } }
      if (payload._tag === "RequestSnapshot") return tab.connect("nav", "/settled")
      const id = ++navigation
      event({ _tag: "NavigationStarted", navigation: id, href: payload.href ?? "/back", kind: "push", by: "user" })
      setTimeout(() => event({ _tag: "NavigationEnded", navigation: id, outcome: "committed", screen: "Ready" }), 5)
    })
    expect(await call(sessions, "navigate", { href: "/orders?page=2" })).toMatchObject({
      tabId: "nav",
      href: "/orders?page=2",
      outcome: "committed",
      screen: "Ready",
      durationMs: 10,
    })
    expect(await call(sessions, "back")).toMatchObject({ href: "/back", outcome: "committed" })
    expect(await call(sessions, "wait_for_idle", { quietMillis: 10 })).toMatchObject({ idle: true, href: "/settled" })
    // Another origin never reaches the tab.
    expect(await call(sessions, "navigate", { href: "//evil.example/x" }, true)).toContain("path within the app")
    expect(navigation).toBe(2)
  })

  it("returns Advisor findings only for the selected tab and marks a stale snapshot", async () => {
    const sessions = createBridgeSessions()
    const app = browser(sessions)
    app.connect("slow", "/orders")
    browser(sessions).connect("fast", "/")
    app.hot.send(BRIDGE_EVENTS.event, {
      tabId: "slow",
      payload: {
        _tag: "LoaderEnded",
        seq: 2,
        at: 935,
        route: "orders",
        key: "orders",
        millis: 935,
        outcome: "success",
      },
    })
    await call(sessions, "get_findings", {}, true)
    expect(await call(sessions, "get_findings", { tabId: "slow", timeoutMillis: 20 })).toMatchObject({
      tabId: "slow",
      fresh: false,
      findings: [
        { severity: "problem", title: expect.stringContaining("935ms"), targetSeq: 2, targetOrigin: "client" },
      ],
    })
    expect(await call(sessions, "get_findings", { tabId: "fast", timeoutMillis: 20 })).toMatchObject({ findings: [] })
  })

  it("preserves unframed single-tab clients and measures only the latest navigation to commit", async () => {
    const sessions = createBridgeSessions()
    const { hot, client } = browser(sessions)
    hot.send(BRIDGE_EVENTS.snapshot, snapshot("/old"))
    expect(await call(sessions, "get_bottleneck")).toMatchObject({ totalMs: null })
    await call(sessions, "invalidate", { keys: ["cache"] })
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
    expect(await call(sessions, "get_bottleneck")).toMatchObject({
      href: "/new",
      totalMs: 10,
      bottleneck: { label: "fast", millis: 5, pct: 50 },
      longestRouterPhase: { phase: "views-queue", fiberId: 22, millis: 7 },
      gaps: [
        { startMs: 0, durationMs: 1 },
        { startMs: 8, durationMs: 2 },
      ],
    })
    expect(await call(sessions, "get_trace", { cursor: 2, limit: 1 })).toMatchObject({
      cursor: 3,
      events: [start("/new", 90000)],
    })
  })

  it("pages by arrival across SSR/client seq resets, zero seq, eviction and clear", async () => {
    const store = createBridgeStore({ maxEvents: 3 })
    const synthetic = {
      _tag: "HydrationDecided",
      seq: 0,
      at: 2,
      render: "a",
      href: "/",
      adopted: true,
      reason: "adopted",
      entries: 2,
      pending: 0,
    }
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

  it.live("leaves the router uninstrumented in an insecure browser context", () =>
    Effect.gen(function* () {
      const { hot } = browser(createBridgeSessions())
      const on = vi.spyOn(hot, "on")
      const warnings: string[] = []
      yield* Effect.gen(function* () {
        expect((yield* RouterInspector).enabled).toBe(false)
        expect(document.querySelector("[data-adeptus-devtools]")).toBeNull()
        expect(on).not.toHaveBeenCalled()
      }).pipe(
        Effect.provide(Devtools.layer({ bridge: hot, open: true, webMcp: true })),
        Effect.provideService(Dom, { document: browserContext(false), base: () => new URL("http://192.168.1.2/") }),
        Effect.provide(
          Logger.layer([
            Logger.make(({ logLevel, message }) => {
              if (logLevel === "Warn") warnings.push(String(message))
            }),
          ]),
        ),
      )
      expect(warnings).toEqual([expect.stringContaining("HTTPS or on localhost")])
    }),
  )

  it.live("synchronizes a live Lab with MCP rule changes in both directions and unregisters on teardown", () =>
    Effect.gen(function* () {
      const sessions = createBridgeSessions()
      const { hot, client } = browser(sessions)
      yield* Effect.scoped(
        Effect.gen(function* () {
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
          const root = Option.getOrThrow(
            Option.fromNullishOr(document.querySelector("[data-adeptus-devtools]")?.shadowRoot),
          )
          const click = (label: string) => {
            const button = Array.from(root.querySelectorAll("button")).find((item) =>
              item.textContent?.startsWith(label),
            )
            Option.getOrThrow(Option.fromUndefinedOr(button)).click()
          }
          yield* Effect.promise(() => vi.waitFor(() => expect(sessions.listTabs()).toHaveLength(1)))
          click("Lab")
          client.send(BRIDGE_EVENTS.command, { tabId: "foreign", payload: { _tag: "Navigate", href: "/other" } })
          expect(navigate).not.toHaveBeenCalled()
          const ask = (name: string, args: Record<string, unknown> = {}, error = false) =>
            Effect.promise(() => call(sessions, name, args, error))
          yield* ask("set_chaos_rule", { match: "my-route", delayMillis: 100 })
          yield* Effect.promise(() => vi.waitFor(() => expect(root.textContent).toContain("my-route")))
          yield* ask("set_chaos_rule", { target: "action", match: "reply", fail: "offline" })
          yield* ask("set_chaos_rule", { target: "invalid", match: "*", hold: true }, true)
          expect(yield* chaos.rules).toMatchObject([
            { target: "loader", match: "my-route" },
            { target: "action", match: "reply" },
          ])
          yield* chaos.intercept("loader", "reply", "key")(Effect.void)
          expect(yield* Effect.flip(chaos.intercept("action", "thread", "reply")(Effect.void))).toMatchObject({
            target: "action",
            message: "offline",
          })
          // The snapshot is asked of the tab, not read from what it last sent.
          yield* chaos.setRule({ id: "local", target: "loader", match: "unseen", delayMillis: 5 })
          expect(yield* ask("get_snapshot")).toMatchObject({
            fresh: true,
            snapshot: {
              rules: [{ match: "my-route" }, { match: "reply" }, { match: "unseen" }],
              pending: null,
              origin: null,
            },
          })
          yield* chaos.removeRule("local")
          click("Clear all")
          yield* Effect.promise(() =>
            vi.waitFor(async () =>
              expect(await call(sessions, "get_snapshot")).toMatchObject({ snapshot: { rules: [] } }),
            ),
          )
          click("Fast 3G")
          yield* Effect.promise(() => vi.waitFor(() => expect(sessions.store.getSnapshot()?.rules).toHaveLength(1)))
          yield* ask("clear_chaos_rules")
          yield* Effect.promise(() => vi.waitFor(() => expect(root.textContent).not.toContain("Clear all")))
          expect(yield* chaos.rules).toEqual([])

          // The page's errors and its accessible structure, without form values.
          const page = document.createElement("main")
          page.innerHTML = `<h1>Orders</h1><a href="/orders/1">First order</a>
        <label for="email">Email</label><input id="email" type="email" value="private@example.com">
        <button disabled>Save<span style="display:none">draft</span></button>
        <button title="Publish"> <span style="display:none">draft</span> </button>
        <button><svg role="img"><title>Print</title></svg></button>
        <button><svg><text>Share</text></svg></button>
        <span hidden id="close-label">Close</span><button aria-labelledby="close-label"></button>
        <style>.topbar { display: none }</style>
        <div class="topbar"><button id="threads">Threads</button></div>
        <div style="visibility:hidden"><button>Changes</button><button style="visibility:visible">Help</button></div>`
          document.body.append(page)
          console.error("Adeptus could not load route orders", new Error("boom"))
          expect(yield* ask("get_console")).toMatchObject({
            entries: [{ level: "error", source: "console", message: expect.stringContaining("boom") }],
          })
          const dom = yield* ask("get_dom", { selector: "main" })
          expect(dom).toMatchObject({ truncated: false })
          const outline = (dom as { readonly outline: string }).outline
          expect(outline).toContain(`- heading "Orders" [level=1]`)
          expect(outline).toContain(`- link "First order" /orders/1`)
          expect(outline).toContain(`- textbox "Email" [type=email]`)
          expect(outline).toContain(`- button "Save" [disabled]`)
          expect(outline).toContain(`- button "Publish"`)
          expect(outline).toContain(`- button "Print"`)
          expect(outline).toContain(`- button "Share"`)
          expect(outline).toContain(`- button "Help"`)
          expect(outline).toContain(`- button "Close"`)
          expect(outline).not.toMatch(/Threads|Changes|draft/)
          expect(yield* ask("get_dom", { selector: "#threads" })).toMatchObject({
            outline: "",
            nodes: 0,
            truncated: false,
          })
          expect(outline).not.toContain("private@example.com")
          expect(yield* ask("get_dom", { selector: "#nowhere" }, true)).toContain("#nowhere")
          page.remove()
        }).pipe(
          Effect.provide(Devtools.layer({ bridge: hot, open: true, channel: false })),
          Effect.provideService(Dom, { document: browserContext(true), base: () => new URL("https://test.local/") }),
        ),
      )
      expect(sessions.listTabs()).toEqual([])
    }),
  )

  it.live("runs an agent's commands with the panel's own interpreter, and refuses what the router lacks", () =>
    Effect.gen(function* () {
      const sessions = createBridgeSessions()
      const { hot, client } = browser(sessions)
      const warnings: Array<string> = []
      yield* Effect.scoped(
        Effect.gen(function* () {
          const inspector = yield* RouterInspector
          yield* inspector.attach({
            inspect: Effect.succeed(snapshot("/tools")),
            navigate: () => Effect.void,
            invalidate: () => Effect.void,
            reload: Effect.void,
          })
          const root = Option.getOrThrow(
            Option.fromNullishOr(document.querySelector("[data-adeptus-devtools]")?.shadowRoot),
          )
          const pick = () => root.querySelector<HTMLButtonElement>('button.inspect-tool[aria-label="Pick"]')
          yield* Effect.promise(() => vi.waitFor(() => expect(sessions.listTabs()).toHaveLength(1)))
          const tabId = sessions.listTabs()[0]!.tabId
          // The picker an agent starts is the one the panel shows, and stops.
          client.send(BRIDGE_EVENTS.command, { tabId, payload: { _tag: "StartPick" } })
          yield* Effect.promise(() => vi.waitFor(() => expect(pick()?.getAttribute("aria-pressed")).toBe("true")))
          client.send(BRIDGE_EVENTS.command, { tabId, payload: { _tag: "StopPick" } })
          yield* Effect.promise(() => vi.waitFor(() => expect(pick()?.getAttribute("aria-pressed")).toBe("false")))
          // This router keeps no history of its own: going back is refused, not ignored.
          client.send(BRIDGE_EVENTS.command, { tabId, payload: { _tag: "Back" } })
          yield* Effect.promise(() => vi.waitFor(() => expect(warnings).toEqual(["This tab cannot run Back"])))
        }).pipe(
          Effect.provide(Devtools.layer({ bridge: hot, open: true, channel: false })),
          Effect.provideService(Dom, { document: browserContext(true), base: () => new URL("https://test.local/") }),
          Effect.provide(
            Logger.layer([
              Logger.make(({ message }) => {
                warnings.push(...(Array.isArray(message) ? message : [message]).map(String))
              }),
            ]),
          ),
        ),
      )
    }),
  )

  it.live("gives the page its own cursor back after a picker started over another one ends", () =>
    Effect.gen(function* () {
      const sessions = createBridgeSessions()
      const { hot, client } = browser(sessions)
      document.body.style.cursor = "progress"
      yield* Effect.scoped(
        Effect.gen(function* () {
          const inspector = yield* RouterInspector
          yield* inspector.attach({
            inspect: Effect.succeed(snapshot("/tools")),
            navigate: () => Effect.void,
            invalidate: () => Effect.void,
            reload: Effect.void,
          })
          const pickers = () => document.querySelectorAll("[data-adeptus-picker]").length
          yield* Effect.promise(() => vi.waitFor(() => expect(sessions.listTabs()).toHaveLength(1)))
          const tabId = sessions.listTabs()[0]!.tabId
          client.send(BRIDGE_EVENTS.command, { tabId, payload: { _tag: "StartPick" } })
          client.send(BRIDGE_EVENTS.command, { tabId, payload: { _tag: "StartPick" } })
          yield* Effect.promise(() => vi.waitFor(() => expect(pickers()).toBe(1)))
          expect(document.body.style.cursor).toBe("crosshair")
          client.send(BRIDGE_EVENTS.command, { tabId, payload: { _tag: "StopPick" } })
          yield* Effect.promise(() => vi.waitFor(() => expect(pickers()).toBe(0)))
          expect(document.body.style.cursor).toBe("progress")
        }).pipe(
          Effect.provide(Devtools.layer({ bridge: hot, open: true, channel: false })),
          Effect.provideService(Dom, { document: browserContext(true), base: () => new URL("https://test.local/") }),
        ),
      )
      document.body.style.cursor = ""
    }),
  )

  it("sends nothing while Vite's socket is closed, where each failed send would log another to report", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const listeners = new Map<string, Array<(data: unknown) => void>>()
    const tell = (event: string) => listeners.get(event)?.forEach((callback) => callback({}))
    const sent: Array<string> = []
    let open = true
    // Vite's client: a message for a closed socket is not sent, and console.error says so
    // a microtask later. Firefox closes the socket when the page starts leaving for
    // another document, so a page still waiting for that document's answer logs here.
    const hot: Bridge.ViteHotLike = {
      send: (event) => {
        sent.push(event)
        // Bounded for a failing run: the page's own loop had no end.
        if (!open && sent.length < 50)
          queueMicrotask(() => console.error("[vite]", new Error("send was called before connect")))
      },
      on: (event, callback) => {
        listeners.set(event, [...(listeners.get(event) ?? []), callback])
      },
    }
    const bridge = Bridge.attach(hot, () => undefined, Commands.noTools, {
      tabId: "tab-1",
      refresh: () => Effect.void,
      document,
    })
    try {
      open = false
      tell("vite:ws:disconnect")
      bridge.sendEvent({
        _tag: "NavigationStarted",
        seq: 1,
        at: 50,
        navigation: NavigationId.make(1),
        href: "/dashboard",
        kind: "push",
        by: "user",
      })
      console.error("The page's own error")
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sent).toEqual([])

      open = true
      tell("vite:ws:connect")
      console.error("An error once the socket is back")
      expect(sent).toEqual([BRIDGE_EVENTS.console])
    } finally {
      bridge.dispose()
      quiet.mockRestore()
    }
  })

  it("answers the bridge endpoints from one router, reading at most 1 MiB of a body", async () => {
    const sessions = createBridgeSessions()
    const app = browser(sessions)
    app.connect("editor", "/edit")
    const { handler, dispose } = bridgeHandler({
      sessions,
      runs: Option.none(),
      popoutPage: (url) => Effect.succeed(`<p>${url}</p>`),
    })
    const at = (path: string, init?: RequestInit) =>
      handler(new Request(`http://localhost${BRIDGE_PATHS.devtools}${path}`, init))
    const post = (body: string) =>
      at("/command", { method: "POST", body, headers: { "content-type": "application/json" } })
    expect(await (await at("/tabs")).json()).toEqual({ tabs: sessions.listTabs() })
    expect((await at("/journal?limit=0")).status).toBe(400)
    expect((await at("/journal?cursor=1&since=2")).status).toBe(400)
    expect(await (await at("/journal?cursor=0&limit=5")).json()).toMatchObject({
      tabId: "editor",
      cursor: 0,
      events: [],
    })
    const sent = await post(JSON.stringify({ _tag: "Navigate", href: "/next" }))
    expect(sent.status).toBe(202)
    expect(app.client.send).toHaveBeenCalledWith(BRIDGE_EVENTS.command, {
      tabId: "editor",
      payload: { _tag: "Navigate", href: "/next" },
    })
    expect(await (await post(JSON.stringify({ _tag: "Navigate", href: "https://elsewhere.test/" }))).json()).toEqual({
      error: "Invalid BridgeCommand payload",
    })
    const large = await post(JSON.stringify({ _tag: "Invalidate", keys: ["x".repeat(maxBody)] }))
    expect(large.status).toBe(400)
    expect(await large.json()).toEqual({ error: "Expected a JSON body of at most 1 MiB" })
    expect((await at("/runs")).status).toBe(404)
    expect(await (await at("/popout")).text()).toContain("/popout")
    expect(await (await at("/nowhere")).json()).toMatchObject({
      error: expect.stringContaining("Unknown devtools bridge endpoint"),
    })
    await dispose()
  })
})
