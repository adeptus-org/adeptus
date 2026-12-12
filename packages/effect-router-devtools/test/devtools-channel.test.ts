// Deterministic Effect tests for the BroadcastChannel multi-tab & pop-out protocol
// using Channel.makeMemoryHub (exact Schema encode/decode across isolated peers).
import { Effect, Exit, Option, Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Inspector, NavigationId, type Journal } from "effect-router"
import type * as ChannelProtocol from "../src/ChannelProtocol"
import * as Channel from "../src/Channel"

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
  levels: [{ routeId: "home", kind: "page", key: "home", guarded: false, serviceKeys: [] }],
  routes: [{ id: "home", path: "/" }],
  cache: [{ key: "home", stale: false, freshLeftMillis: 5000, usableLeftMillis: 10000, builtFrom: [], dependents: ["list"], families: [], retained: true, version: "v1" }],
  optimistic: [],
  held: [],
  rules: [],
})

describe("devtools BroadcastChannel protocol", () => {
  it("discovers multiple tabs, claims/releases, backfills history, runs remote commands, and recovers from connection loss", async () => {
    await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const hub = yield* Channel.makeMemoryHub
      const tabAScope = yield* Scope.make()

      let tabAClaimed = false
      let travelledSeq: number | undefined
      let pickingStarted = false
      const navigated: Array<string> = []
      const invalidated: Array<ReadonlyArray<string>> = []
      const chaos = yield* Inspector.makeChaos

      const handleA: RouterHandle = {
        invalidate: (keys) => Effect.sync(() => { invalidated.push(keys) }),
        navigate: (href) => Effect.sync(() => { navigated.push(href) }),
        reload: Effect.void,
        inspect: Effect.succeed(makeSnapshot("/projects/42")),
        simulateInvalidate: () => Effect.succeed(["home", "list"]),
        diffAt: (from, to) => [{ path: "screen.href", before: `/s-${from}`, after: `/s-${to}` }],
        chaos,
      }

      const historyA: Array<RouterEvent> = [
        { _tag: "NavigationStarted", seq: 1, at: 100, navigation: NavigationId.make(1), href: "/projects/42", kind: "push", by: "user" },
      ]

      const tabA = yield* Channel.attachAppTab(hub.peer(), {
        tabId: "tab-a",
        getSummary: () => Effect.succeed(makeTabSummary("tab-a", "/projects/42", true)),
        getEvents: () => Effect.succeed(historyA),
        getHandle: () => Option.some(handleA),
        travel: (seq) => { travelledSeq = seq },
        resume: () => { travelledSeq = undefined },
        startPick: () => { pickingStarted = true },
        stopPick: () => { pickingStarted = false },
        onClaimedChange: (claimed) => { tabAClaimed = claimed },
      }).pipe(Effect.provideService(Scope.Scope, tabAScope))

      let tabBClaimed = false
      const tabB = yield* Channel.attachAppTab(hub.peer(), {
        tabId: "tab-b",
        getSummary: () => Effect.succeed(makeTabSummary("tab-b", "/search", false)),
        getEvents: () => Effect.succeed([]),
        getHandle: () => Option.some({ ...handleA, inspect: Effect.succeed(makeSnapshot("/search")) }),
        travel: () => {},
        resume: () => {},
        onClaimedChange: (claimed) => { tabBClaimed = claimed },
      })

      let observedTabs: ReadonlyArray<ChannelProtocol.TabSummary> = []
      let observedSelected: string | undefined
      let observedConnected = false
      let receivedHistory: ReadonlyArray<RouterEvent> = []
      const receivedEvents: Array<RouterEvent> = []
      let receivedDiffs: ReadonlyArray<StateDiffEntry> = []
      let receivedImpacted: ReadonlyArray<string> = []
      let receivedPicked: ChannelProtocol.PickedElementInfo | undefined

      const popout = yield* Channel.attachPopout(hub.peer(), {
        onTabsChanged: (tabs, selected, connected) => {
          observedTabs = tabs
          observedSelected = selected
          observedConnected = connected
        },
        onHistory: (events) => { receivedHistory = events },
        onEvent: (event) => { receivedEvents.push(event) },
        onSnapshot: () => {},
        onDiff: (_from, _to, diffs) => { receivedDiffs = diffs },
        onImpacted: (keys) => { receivedImpacted = keys },
        onPicked: (info) => { receivedPicked = info },
        onDockBack: () => {},
      }, { popoutId: "pop-1", initialTabId: "tab-a", followFocused: true })

      // Allow fibers to process Discover / Hello / Claim / History
      yield* Effect.sleep("20 millis")
      expect(observedTabs.map((t) => t.tabId).sort()).toEqual(["tab-a", "tab-b"])
      expect(observedSelected).toBe("tab-a")
      expect(observedConnected).toBe(true)
      expect(tabAClaimed).toBe(true)
      expect(tabBClaimed).toBe(false)
      expect(receivedHistory).toHaveLength(1)

      // Stream live event from tab A
      yield* tabA.sendEvent({ _tag: "NavigationEnded", seq: 2, at: 150, navigation: NavigationId.make(1), outcome: "committed", screen: "Ready" })
      yield* Effect.sleep("10 millis")
      expect(receivedEvents).toHaveLength(1)

      // Execute remote commands + diff + simulate from pop-out
      yield* popout.sendCommand({ _tag: "Navigate", href: "/projects/99" })
      yield* popout.sendCommand({ _tag: "Invalidate", keys: ["home"] })
      yield* popout.sendCommand({ _tag: "Travel", seq: 2 })
      yield* popout.sendCommand({ _tag: "SetChaosRule", rule: { id: "r1", target: "loader", match: "*", delayMillis: 250, enabled: true } })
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
    })))
  })
})
