// Deterministic Effect tests for the BroadcastChannel multi-tab & pop-out protocol
// using Channel.makeMemoryHub (exact Schema encode/decode across isolated peers).
import { Deferred, Effect, Exit, Option, Scope, Stream } from "effect"
import { constVoid } from "effect/Function"
import { describe, expect, it, vi } from "vitest"
import { Inspector, NavigationId, RunId, type Journal } from "@adeptus/core"
import type * as ChannelProtocol from "../src/ChannelProtocol"
import * as Channel from "../src/Channel"
import * as Commands from "../src/Commands"

type RouterEvent = Journal.RouterEvent
type RouterHandle = Inspector.RouterHandle
type RouterInspectionSnapshot = Inspector.RouterInspectionSnapshot
type StateDiffEntry = Inspector.StateDiffEntry

const makeTabSummary = (tabId: string, href: string, focused: boolean): ChannelProtocol.TabSummary => ({
  tabId,
  title: `App ${tabId}`,
  href,
  origin: "http://localhost:5174",
  focused,
  failures: 0,
  heldCount: 0,
  eventCount: 1,
  lastSeen: 1000,
})

const makeSnapshot = (href: string): RouterInspectionSnapshot => ({
  href,
  screen: "Ready",
  pending: null,
  origin: null,
  levels: [{ routeId: "home", kind: "page", key: "home", guarded: false, scoped: false, serviceKeys: [] }],
  routes: [{ id: "home", path: "/" }],
  cache: [
    {
      key: "home",
      stale: false,
      freshLeftMillis: 5000,
      usableLeftMillis: 10000,
      builtFrom: [],
      dependents: ["list"],
      families: [],
      retained: true,
      version: "v1",
    },
  ],
  optimistic: [],
  held: [],
  rules: [],
})

describe("devtools BroadcastChannel protocol", () => {
  it("strips submitted fields from live events and the pop-out's replacement history", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const hub = yield* Channel.makeMemoryHub
          const event = {
            _tag: "ActionRun",
            seq: 1,
            at: 1,
            run: RunId.make(1),
            route: "edit",
            href: "/edit",
            intent: "save",
            status: "pending",
          } as const
          const raw = { ...event, fields: { password: "secret" } }
          const safe = { ...event, fieldsRedacted: true }
          const tab = yield* Channel.attachAppTab(hub.peer(), {
            tabId: "editor",
            getSummary: () => Effect.succeed(makeTabSummary("editor", "/edit", true)),
            getEvents: () => Effect.succeed([raw]),
            getHandle: Option.none,
            tools: Commands.noTools,
            onClaimedChange: constVoid,
          })
          const onHistory = vi.fn()
          const onEvent = vi.fn()
          yield* Channel.attachPopout(
            hub.peer(),
            {
              onTabsChanged: constVoid,
              onHistory,
              onEvent,
              onSnapshot: constVoid,
              onDiff: constVoid,
              onImpacted: constVoid,
              onDockBack: constVoid,
            },
            { popoutId: "pop", initialTabId: "editor" },
          )
          yield* Effect.promise(() => vi.waitFor(() => expect(onHistory).toHaveBeenCalledWith([safe], null)))
          yield* tab.sendEvent(raw)
          yield* Effect.promise(() => vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith(safe)))
        }),
      ),
    ))

  it("targets one app and one inspector without re-inspecting the router on hover or scroll", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const hub = yield* Channel.makeMemoryHub
          const highlight = vi.fn()
          const visibility = vi.fn()
          const inspect = vi.fn(() => makeSnapshot("/"))
          const navigating = yield* Deferred.make<void>()
          const commit = yield* Deferred.make<void>()
          const app = (tabId: string) =>
            Channel.attachAppTab(hub.peer(), {
              tabId,
              getSummary: () => Effect.succeed(makeTabSummary(tabId, "/", false)),
              getEvents: () => Effect.succeed([]),
              getHandle: () =>
                Option.some({
                  inspect: Effect.sync(inspect),
                  invalidate: () => Effect.void,
                  reload: Effect.void,
                  navigate: () => Effect.andThen(Deferred.succeed(navigating, undefined), Deferred.await(commit)),
                }),
              tools: Commands.noTools,
              onClaimedChange: constVoid,
              highlightAncestor: (request) => highlight(tabId, request),
            })
          const popout = (popoutId: string) =>
            Channel.attachPopout(
              hub.peer(),
              {
                onTabsChanged: constVoid,
                onHistory: constVoid,
                onEvent: constVoid,
                onSnapshot: constVoid,
                onDiff: constVoid,
                onImpacted: constVoid,
                onDockBack: constVoid,
                onVisibility: (id, status) => visibility(popoutId, id, status),
              },
              { popoutId, initialTabId: "a" },
            )
          const check = (assertion: () => void) => Effect.promise(() => vi.waitFor(assertion, { interval: 10 }))
          const a = yield* app("a")
          yield* app("b")
          const first = yield* popout("first")
          const second = yield* popout("second")
          const show = { _tag: "Show", handleId: "row", preview: true } as const
          yield* first.highlightAncestor(show)
          yield* check(() => expect(highlight).toHaveBeenCalledExactlyOnceWith("a", show))
          inspect.mockClear()
          yield* a.sendVisibility("row", "above")
          yield* check(() => expect(visibility).toHaveBeenCalledExactlyOnceWith("first", "row", "above"))
          yield* second.highlightAncestor({ _tag: "Clear" })
          yield* second.highlightAncestor({ _tag: "ScrollIntoView", handleId: "row" })
          yield* first.highlightAncestor({ _tag: "ScrollIntoView", handleId: "row" })
          yield* check(() =>
            expect(highlight).toHaveBeenLastCalledWith("a", { _tag: "ScrollIntoView", handleId: "row" }),
          )
          expect(highlight).toHaveBeenCalledTimes(2)
          expect(inspect).not.toHaveBeenCalled()
          const other = { ...show, handleId: "counter", preview: false }
          yield* second.highlightAncestor(other)
          yield* check(() => expect(highlight).toHaveBeenLastCalledWith("a", other))
          yield* second.release
          yield* check(() => expect(highlight).toHaveBeenLastCalledWith("a", show))
          // Releasing the window must not wait for the pending route's precommit.
          yield* first.sendCommand({ _tag: "Navigate", href: "/slow" })
          yield* Deferred.await(navigating)
          yield* first.selectTab("b")
          yield* check(() => expect(highlight).toHaveBeenLastCalledWith("a", { _tag: "Clear" }))
          yield* Deferred.succeed(commit, undefined)
          yield* first.highlightAncestor(show)
          yield* check(() => expect(highlight).toHaveBeenLastCalledWith("b", show))
          yield* first.release
          yield* check(() => expect(highlight).toHaveBeenLastCalledWith("b", { _tag: "Clear" }))
        }),
      ),
    ))

  it("discovers multiple tabs, claims/releases, backfills history, runs remote commands, and recovers from connection loss", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const hub = yield* Channel.makeMemoryHub
          const tabAScope = yield* Scope.make()

          let tabAClaimed = false
          let travelledSeq: number | undefined
          let pickingStarted = false
          const navigated: Array<string> = []
          const invalidated: Array<ReadonlyArray<string>> = []
          const chaos = yield* Inspector.makeChaos

          const handleA: RouterHandle = {
            invalidate: (keys) =>
              Effect.sync(() => {
                invalidated.push(keys)
              }),
            navigate: (href) =>
              Effect.sync(() => {
                navigated.push(href)
              }),
            reload: Effect.void,
            inspect: Effect.succeed(makeSnapshot("/projects/42")),
            simulateInvalidate: () => Effect.succeed(["home", "list"]),
            diffAt: (from, to) => [{ path: "screen.href", before: `/s-${from}`, after: `/s-${to}` }],
            chaos,
          }

          const historyA: Array<RouterEvent> = [
            {
              _tag: "NavigationStarted",
              seq: 1,
              at: 100,
              navigation: NavigationId.make(1),
              href: "/projects/42",
              kind: "push",
              by: "user",
            },
          ]

          const tabA = yield* Channel.attachAppTab(hub.peer(), {
            tabId: "tab-a",
            getSummary: () => Effect.succeed(makeTabSummary("tab-a", "/projects/42", true)),
            getEvents: () => Effect.succeed(historyA),
            getHandle: () => Option.some(handleA),
            tools: {
              ...Commands.noTools,
              travel: (seq) =>
                Effect.sync(() => {
                  travelledSeq = seq
                }),
              resume: Effect.sync(() => {
                travelledSeq = undefined
              }),
              startPick: Effect.sync(() => {
                pickingStarted = true
              }),
              stopPick: Effect.sync(() => {
                pickingStarted = false
              }),
            },
            onClaimedChange: (claimed) => {
              tabAClaimed = claimed
            },
          }).pipe(Effect.provideService(Scope.Scope, tabAScope))

          let tabBClaimed = false
          const tabB = yield* Channel.attachAppTab(hub.peer(), {
            tabId: "tab-b",
            getSummary: () => Effect.succeed(makeTabSummary("tab-b", "/search", false)),
            getEvents: () => Effect.succeed([]),
            getHandle: () => Option.some({ ...handleA, inspect: Effect.succeed(makeSnapshot("/search")) }),
            tools: Commands.noTools,
            onClaimedChange: (claimed) => {
              tabBClaimed = claimed
            },
          })

          let observedTabs: ReadonlyArray<ChannelProtocol.TabSummary> = []
          let observedSelected: string | undefined
          let observedConnected = false
          let receivedHistory: ReadonlyArray<RouterEvent> = []
          const receivedEvents: Array<RouterEvent> = []
          let receivedDiffs: ReadonlyArray<StateDiffEntry> = []
          let receivedImpacted: ReadonlyArray<string> = []
          let receivedPicked: ChannelProtocol.PickedElementInfo | undefined

          const popout = yield* Channel.attachPopout(
            hub.peer(),
            {
              onTabsChanged: (tabs, selected, connected) => {
                observedTabs = tabs
                observedSelected = selected
                observedConnected = connected
              },
              onHistory: (events) => {
                receivedHistory = events
              },
              onEvent: (event) => {
                receivedEvents.push(event)
              },
              onSnapshot: () => {},
              onDiff: (_from, _to, diffs) => {
                receivedDiffs = diffs
              },
              onImpacted: (keys) => {
                receivedImpacted = keys
              },
              onPicked: (info) => {
                receivedPicked = info
              },
              onDockBack: () => {},
            },
            { popoutId: "pop-1", initialTabId: "tab-a", followFocused: true },
          )

          // Allow fibers to process Discover / Hello / Claim / History
          yield* Effect.sleep("20 millis")
          expect(observedTabs.map((t) => t.tabId).sort()).toEqual(["tab-a", "tab-b"])
          expect(observedSelected).toBe("tab-a")
          expect(observedConnected).toBe(true)
          expect(tabAClaimed).toBe(true)
          expect(tabBClaimed).toBe(false)
          expect(receivedHistory).toHaveLength(1)

          // Stream live event from tab A
          yield* tabA.sendEvent({
            _tag: "NavigationEnded",
            seq: 2,
            at: 150,
            navigation: NavigationId.make(1),
            outcome: "committed",
            screen: "Ready",
          })
          yield* Effect.sleep("10 millis")
          expect(receivedEvents).toHaveLength(1)

          // Execute remote commands + diff + simulate from pop-out
          yield* popout.sendCommand({ _tag: "Navigate", href: "/projects/99" })
          yield* popout.sendCommand({ _tag: "Invalidate", keys: ["home"] })
          yield* popout.sendCommand({ _tag: "Travel", seq: 2 })
          yield* popout.sendCommand({
            _tag: "SetChaosRule",
            rule: { id: "r1", target: "loader", match: "*", delayMillis: 250, enabled: true },
          })
          yield* popout.requestDiff(1, 2)
          yield* popout.requestSimulate(["home"])
          yield* Effect.sleep("20 millis")

          expect(navigated).toEqual(["/projects/99"])
          expect(invalidated).toEqual([["home"]])
          expect(travelledSeq).toBe(2)
          expect(yield* chaos.rules).toHaveLength(1)
          expect(receivedDiffs).toEqual([{ path: "screen.href", before: "/s-1", after: "/s-2" }])
          expect(receivedImpacted).toEqual(["home", "list"])

          // Pop-out activates Pick Element over BroadcastChannel -> app tab picks -> sends ElementPicked back
          yield* popout.sendCommand({ _tag: "StartPick" })
          yield* Effect.sleep("10 millis")
          expect(pickingStarted).toBe(true)
          yield* tabA.sendPicked({
            selector: "h1.title",
            tagName: "h1",
            routeId: "project-layout",
            levelKind: "layout",
            key: "ProjectById:42",
            guarded: true,
            serviceKeys: ["app/Auth"],
            stale: true,
            builtFrom: ["session"],
            dependents: ["projects"],
            lastLoadMillis: 956,
            lastLoadOrigin: "server",
            lastLoadSeq: 3,
            blockedCommit: true,
          })
          yield* Effect.sleep("10 millis")
          expect(receivedPicked?.routeId).toBe("project-layout")
          expect(receivedPicked?.lastLoadMillis).toBe(956)
          expect(receivedPicked?.blockedCommit).toBe(true)

          // Close tab A -> Bye -> pop-out detects connection lost while keeping events
          yield* Scope.close(tabAScope, Exit.void)
          yield* Effect.sleep("20 millis")
          expect(observedConnected).toBe(false)
          expect(receivedHistory).toHaveLength(1)

          // Switch to tab B -> tab B is claimed
          yield* popout.selectTab(tabB.tabId)
          yield* Effect.sleep("20 millis")
          expect(observedSelected).toBe("tab-b")
          expect(tabBClaimed).toBe(true)
        }),
      ),
    )
  })

  it("delivers a message sent as soon as a port has subscribed, before its reader runs", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const hub = yield* Channel.makeMemoryHub
          const listener = hub.peer()
          const sender = hub.peer()
          const messages = yield* listener.subscribe
          yield* sender.send({ _tag: "Bye", tabId: "early" })
          expect(Option.getOrUndefined(yield* Stream.runHead(messages))).toEqual({ _tag: "Bye", tabId: "early" })
        }),
      ),
    )
  })
})
