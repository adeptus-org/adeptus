import { Boolean as Bool, Clock, Effect, Match, MutableRef, Option, PubSub, Result, Schema, Scope, Stream } from "effect"
import { constVoid } from "effect/Function"
import type { Inspector, Journal } from "@adeptus/core"
import type { BridgeCommand } from "./BridgeProtocol"
import { ChannelMessage, DEFAULT_CHANNEL_NAME, type PickedElementInfo, type TabSummary } from "./ChannelProtocol"
import type { HighlightRequest, HighlightStatus } from "./ChannelProtocol"
import type { InstanceSnapshot } from "./InstanceSnapshot"
import { withoutActionFields } from "./Metadata"

type RouterEvent = Journal.RouterEvent
type RouterHandle = Inspector.RouterHandle
type RouterInspectionSnapshot = Inspector.RouterInspectionSnapshot
type StateDiffEntry = Inspector.StateDiffEntry

const codec = Schema.toCodecJson(ChannelMessage)
const encodeMessage = Schema.encodeSync(codec)
const decodeMessage = Schema.decodeUnknownOption(codec)

/**
 * Abstract BroadcastChannel transport port: `openBroadcast` uses the browser's native
 * `BroadcastChannel`, while `makeMemoryHub` provides an in-memory multi-peer hub for tests.
 */
export interface ChannelPort {
  readonly send: (message: ChannelMessage) => Effect.Effect<void>
  /** Subscribes now, for the scope: no message sent after it returns is missed. */
  readonly subscribe: Effect.Effect<Stream.Stream<ChannelMessage>, never, Scope.Scope>
}

interface BroadcastChannelLike {
  postMessage: (data: unknown) => void
  addEventListener: (type: "message", listener: (event: { readonly data: unknown }) => void) => void
  removeEventListener: (type: "message", listener: (event: { readonly data: unknown }) => void) => void
  close: () => void
}

interface BroadcastHost {
  readonly BroadcastChannel?: (new (name: string) => BroadcastChannelLike) | undefined
}

/** Opens a scoped `ChannelPort` over the browser's native `BroadcastChannel` API. */
export const openBroadcast = (
  name: string = DEFAULT_CHANNEL_NAME,
  host: BroadcastHost = globalThis,
): Effect.Effect<Option.Option<ChannelPort>, never, Scope.Scope> =>
  Option.match(Option.fromUndefinedOr(host.BroadcastChannel), {
    onNone: () => Effect.succeed(Option.none()),
    onSome: (Ctor) => Effect.gen(function*() {
      const pubsub = yield* PubSub.unbounded<ChannelMessage>()
      const channel = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const bc = new Ctor(name)
          const onMessage = (event: { readonly data: unknown }) => {
            Option.match(decodeMessage(event.data), {
              onNone: constVoid,
              onSome: (message) => PubSub.publishUnsafe(pubsub, message),
            })
          }
          bc.addEventListener("message", onMessage)
          return { bc, onMessage }
        }),
        ({ bc, onMessage }) =>
          Effect.sync(() => {
            bc.removeEventListener("message", onMessage)
            bc.close()
          }),
      )
      return Option.some<ChannelPort>({
        send: (message) =>
          Effect.sync(() => {
            try {
              channel.bc.postMessage(encodeMessage(message))
            } catch (error) {
              // Only ignore InvalidStateError when channel is already closed during unload.
              Bool.match(error instanceof DOMException && error.name === "InvalidStateError", {
                onTrue: constVoid,
                onFalse: () => console.warn("[adeptus-devtools] Failed to post BroadcastChannel message:", message._tag, error),
              })
            }
          }),
        subscribe: Effect.map(PubSub.subscribe(pubsub), Stream.fromSubscription),
      })
    }),
  })

/**
 * In-memory multi-peer BroadcastChannel hub for deterministic tests: every message
 * published by one peer is delivered (Schema-encoded and decoded) to all *other* peers.
 */
export const makeMemoryHub = Effect.gen(function*() {
  const bus = yield* PubSub.unbounded<{ readonly sender: symbol; readonly raw: unknown }>()
  const peer = (): ChannelPort => {
    const id = Symbol("peer")
    return {
      send: (message) => PubSub.publish(bus, { sender: id, raw: encodeMessage(message) }).pipe(Effect.asVoid),
      subscribe: Effect.map(PubSub.subscribe(bus), (subscription) => Stream.fromSubscription(subscription).pipe(
        Stream.filter((envelope) => envelope.sender !== id),
        Stream.filterMap((envelope) => Option.match(decodeMessage(envelope.raw), {
          onNone: () => Result.failVoid,
          onSome: Result.succeed,
        })),
      )),
    }
  }
  return { peer }
})

export interface AppTabOptions {
  readonly tabId: string
  readonly getSummary: () => Effect.Effect<TabSummary>
  readonly getInstances?: Effect.Effect<InstanceSnapshot>
  readonly revealInstance?: (handleId: string) => void
  readonly highlightAncestor?: (request: HighlightRequest) => void
  readonly getEvents: () => Effect.Effect<ReadonlyArray<RouterEvent>>
  readonly getHandle: () => Option.Option<RouterHandle>
  readonly travel: (seq: number) => void
  readonly resume: () => void
  readonly startPick?: (() => void) | undefined
  readonly stopPick?: (() => void) | undefined
  readonly startXray?: (() => void) | undefined
  readonly stopXray?: (() => void) | undefined
  readonly setComponentProps?: ((handleId: string, props: unknown) => void) | undefined
  readonly resetComponentProps?: ((handleId: string) => void) | undefined
  readonly setComponentFollow?: ((handleId: string, name: string, value: unknown) => void) | undefined
  readonly remountRef?: ((handleId: string) => void) | undefined
  readonly overrideRegionState?: ((handleId: string, mode: Inspector.RegionOverrideMode) => void) | undefined
  readonly setTemplateData?: ((handleId: string, data: unknown) => void) | undefined
  readonly resetTemplateData?: ((handleId: string) => void) | undefined
  readonly overrideScreenState?: ((handleId: string, mode: Inspector.RegionOverrideMode) => void) | undefined
  readonly onCommandSnapshot?: (snapshot: RouterInspectionSnapshot) => void
  readonly onClaimedChange: (claimed: boolean) => void
}

/**
 * Attaches an app tab to a `ChannelPort`: advertises presence (`Hello`/`Bye`), streams
 * events & snapshots, answers history/diff/simulate queries, and executes remote commands.
 */
export const attachAppTab = (
  port: ChannelPort,
  options: AppTabOptions,
): Effect.Effect<{
  readonly tabId: string
  readonly announce: Effect.Effect<void>
  readonly sendEvent: (event: RouterEvent) => Effect.Effect<void>
  readonly sendSnapshot: (snapshot: RouterInspectionSnapshot) => Effect.Effect<void>
  readonly sendPicked: (info: PickedElementInfo) => Effect.Effect<void>
  readonly sendVisibility: (handleId: string, status: HighlightStatus) => Effect.Effect<void>
  readonly dockBack: Effect.Effect<void>
}, never, Scope.Scope> =>
  Effect.gen(function*() {
    const scope = yield* Scope.Scope
    const claimants = MutableRef.make(new Set<string>())
    const updateClaimed = () => options.onClaimedChange(MutableRef.get(claimants).size > 0)
    // Only the last inspector to interact controls the app. Closing it restores
    // the previous inspector without retaining DOM nodes or component data.
    const targets = new Map<string, Extract<HighlightRequest, { _tag: "Show" }>>()
    const owner = () => Array.from(targets.keys()).at(-1)
    const releaseHighlight = (popoutId: string) => {
      const active = owner() === popoutId
      targets.delete(popoutId)
      Bool.match(active, {
        onTrue: () => options.highlightAncestor?.(Array.from(targets.values()).at(-1) ?? { _tag: "Clear" }),
        onFalse: constVoid,
      })
    }
    const highlight = (popoutId: string, request: HighlightRequest) => Match.valueTags(request, {
      Show: target => {
        targets.delete(popoutId)
        targets.set(popoutId, target)
        options.highlightAncestor?.(target)
      },
      ScrollIntoView: target => Bool.match(owner() === popoutId, {
        onTrue: () => options.highlightAncestor?.(target), onFalse: constVoid,
      }),
      Clear: () => releaseHighlight(popoutId),
    })
    const sendVisibility = (handleId: string, status: HighlightStatus) =>
      Option.match(Option.fromUndefinedOr(owner()), {
        onNone: () => Effect.void,
        onSome: popoutId => port.send({ _tag: "AncestorVisibility", tabId: options.tabId, popoutId, handleId, status }),
      })

    const announce: Effect.Effect<void> = Effect.flatMap(options.getSummary(), (tab) => port.send({ _tag: "Hello", tab }))
    const sendEvent = (event: RouterEvent) => port.send({ _tag: "Event", tabId: options.tabId, event: withoutActionFields(event) })
    const sendSnapshot = (snapshot: RouterInspectionSnapshot) => port.send({ _tag: "Snapshot", tabId: options.tabId, snapshot })
    const sendPicked = (info: PickedElementInfo) => port.send({ _tag: "ElementPicked", tabId: options.tabId, info })
    const dockBack = Effect.gen(function*() {
      targets.clear()
      MutableRef.set(claimants, new Set())
      updateClaimed()
      yield* port.send({ _tag: "DockBack", tabId: options.tabId })
    })

    const runCommand = (command: BridgeCommand): Effect.Effect<void> =>
      Option.match(options.getHandle(), {
        onNone: () => Effect.void,
        onSome: (handle) =>
          Match.valueTags(command, {
            Invalidate: ({ keys }) => handle.invalidate(keys),
            Navigate: ({ href }) => handle.navigate(href),
            Back: () => handle.back ?? Effect.void,
            Forward: () => handle.forward ?? Effect.void,
            Reload: () => handle.reload,
            Travel: ({ seq }) => Effect.sync(() => options.travel(seq)),
            Resume: () => Effect.sync(() => options.resume()),
            SetChaosRule: ({ rule }) => handle.chaos?.setRule(rule) ?? Effect.void,
            RemoveChaosRule: ({ id }) => handle.chaos?.removeRule(id) ?? Effect.void,
            ClearChaosRules: () => handle.chaos?.clearRules ?? Effect.void,
            ReleaseHeld: ({ id }) => Effect.asVoid(handle.chaos?.release(id) ?? Effect.void),
            ReleaseAllHeld: () => Effect.asVoid(handle.chaos?.releaseAll ?? Effect.void),
            StartPick: () => Effect.sync(() => options.startPick?.()),
            StopPick: () => Effect.sync(() => options.stopPick?.()),
            StartXray: () => Effect.sync(() => options.startXray?.()),
            StopXray: () => Effect.sync(() => options.stopXray?.()),
            SetComponentProps: ({ handleId, props }) => Effect.sync(() => options.setComponentProps?.(handleId, props)),
            ResetComponentProps: ({ handleId }) => Effect.sync(() => options.resetComponentProps?.(handleId)),
            SetComponentFollow: ({ handleId, name, value }) => Effect.sync(() => options.setComponentFollow?.(handleId, name, value)),
            RemountRef: ({ handleId }) => Effect.sync(() => options.remountRef?.(handleId)),
            OverrideRegionState: ({ handleId, mode }) => Effect.sync(() => options.overrideRegionState?.(handleId, mode)),
            SetTemplateData: ({ handleId, data }) => Effect.sync(() => options.setTemplateData?.(handleId, data)),
            ResetTemplateData: ({ handleId }) => Effect.sync(() => options.resetTemplateData?.(handleId)),
            OverrideScreenState: ({ handleId, mode }) => Effect.sync(() => options.overrideScreenState?.(handleId, mode)),
            RequestSnapshot: () => Effect.void,
          }).pipe(
            Effect.andThen(
              Option.match(Option.fromUndefinedOr(handle.inspect), {
                onNone: () => Effect.void,
                onSome: (inspect) => Effect.flatMap(inspect, (snapshot) => {
                  options.onCommandSnapshot?.(snapshot)
                  return sendSnapshot(snapshot)
                }),
              }),
            ),
            Effect.andThen(announce),
          ),
      })

    const incoming = Stream.filter(yield* port.subscribe, (message) => !("tabId" in message) || message.tabId === options.tabId)
    yield* Effect.forkScoped(
      Stream.runForEach(incoming, (message) =>
        Match.valueTags(message, {
          Discover: () => announce,
          PopoutClaim: ({ popoutId }) => {
            return Effect.sync(() => {
              const next = new Set(MutableRef.get(claimants))
              next.add(popoutId)
              MutableRef.set(claimants, next)
              updateClaimed()
            })
          },
          PopoutRelease: ({ popoutId }) => {
            return Effect.sync(() => {
              releaseHighlight(popoutId)
              const next = new Set(MutableRef.get(claimants))
              next.delete(popoutId)
              MutableRef.set(claimants, next)
              updateClaimed()
            })
          },
          RequestHistory: () => {
            return Effect.gen(function*() {
              const snapshot = yield* Option.match(options.getHandle(), {
                onNone: () => Effect.succeed<RouterInspectionSnapshot | null>(null),
                onSome: (handle) => handle.inspect ?? Effect.succeed<RouterInspectionSnapshot | null>(null),
              })
              // Events sent while inspection was suspended must also be in
              // the replacement history the receiver is about to install.
              const events = yield* options.getEvents()
              yield* port.send({ _tag: "History", tabId: options.tabId, events: events.map(withoutActionFields), snapshot })
            })
          },
          InstanceRequest: ({ tabId, popoutId }) =>
            Effect.flatMap(options.getInstances ?? Effect.succeed(null), (snapshot) =>
              port.send({ _tag: "InstanceResponse", tabId, popoutId, snapshot })),
          RevealInstance: ({ handleId }) => Effect.sync(() => options.revealInstance?.(handleId)),
          HighlightAncestor: ({ popoutId, request }) => Effect.when(
            Effect.sync(() => highlight(popoutId, request)),
            Effect.sync(() => MutableRef.get(claimants).has(popoutId)),
          ),
          AncestorVisibility: () => Effect.void,
          InstanceResponse: () => Effect.void,
          DiffRequest: ({ requestId, fromSeq, toSeq }) => {
            const diffs = Option.match(options.getHandle(), {
              onNone: (): ReadonlyArray<StateDiffEntry> => [],
              onSome: (handle) => handle.diffAt?.(fromSeq, toSeq) ?? [],
            })
            return port.send({ _tag: "DiffResponse", tabId: options.tabId, requestId, diffs: [...diffs] })
          },
          SimulateRequest: ({ requestId, keys }) => {
            return Option.match(options.getHandle(), {
              onNone: () => port.send({ _tag: "SimulateResponse", tabId: options.tabId, requestId, impacted: [] }),
              onSome: (handle) =>
                Effect.flatMap(
                  handle.simulateInvalidate?.(keys) ?? Effect.succeed([...keys]),
                  (impacted) => port.send({ _tag: "SimulateResponse", tabId: options.tabId, requestId, impacted: [...impacted] }),
                ),
            })
          },
          // A when-ready navigation can be held indefinitely. Keep processing
          // highlights, releases and Lab controls while the router is waiting.
          Command: ({ command }) => Match.value(command).pipe(
            Match.tag("Navigate", "Reload", "Back", "Forward", navigation =>
              Effect.asVoid(Effect.forkIn(runCommand(navigation), scope, { startImmediately: true }))),
            Match.orElse(runCommand),
          ),
          Hello: () => Effect.void,
          Bye: () => Effect.void,
          DockBack: () => Effect.void,
          History: () => Effect.void,
          Event: () => Effect.void,
          Snapshot: () => Effect.void,
          DiffResponse: () => Effect.void,
          SimulateResponse: () => Effect.void,
          ElementPicked: () => Effect.void,
        })),
    )

    yield* announce
    yield* Effect.addFinalizer(() => port.send({ _tag: "Bye", tabId: options.tabId }))

    return { tabId: options.tabId, announce, sendEvent, sendSnapshot, sendPicked, sendVisibility, dockBack }
  })

export interface PopoutCallbacks {
  readonly onTabsChanged: (tabs: ReadonlyArray<TabSummary>, selectedTabId: string | undefined, connected: boolean, lastSeen: number | undefined) => void
  readonly onHistory: (events: ReadonlyArray<RouterEvent>, snapshot: RouterInspectionSnapshot | null) => void
  readonly onEvent: (event: RouterEvent) => void
  readonly onSnapshot: (snapshot: RouterInspectionSnapshot) => void
  readonly onDiff: (fromSeq: number, toSeq: number, diffs: ReadonlyArray<StateDiffEntry>) => void
  readonly onImpacted: (keys: ReadonlyArray<string>) => void
  readonly onInstances?: (snapshot: InstanceSnapshot | null) => void
  readonly onPicked?: ((info: PickedElementInfo) => void) | undefined
  readonly onVisibility?: (handleId: string, status: HighlightStatus) => void
  readonly onDockBack: () => void
}

/**
 * Attaches a pop-out devtools window to a `ChannelPort`: discovers open app tabs,
 * manages tab selection + "Follow the focused tab", detects connection loss while
 * preserving the kept journal, and forwards commands back to the active tab.
 */
export const attachPopout = (
  port: ChannelPort,
  callbacks: PopoutCallbacks,
  options: { readonly popoutId: string; readonly initialTabId?: string | undefined; readonly followFocused?: boolean | undefined },
): Effect.Effect<{
  readonly selectTab: (tabId: string) => Effect.Effect<void>
  readonly setFollowFocused: (follow: boolean) => void
  readonly sendCommand: (command: BridgeCommand) => Effect.Effect<void>
  readonly requestDiff: (fromSeq: number, toSeq: number) => Effect.Effect<void>
  readonly requestInstances: Effect.Effect<void>
  readonly revealInstance: (handleId: string) => Effect.Effect<void>
  readonly highlightAncestor: (request: HighlightRequest) => Effect.Effect<void>
  readonly requestSimulate: (keys: ReadonlyArray<string>) => Effect.Effect<void>
  readonly release: Effect.Effect<void>
  readonly getSelectedTabId: () => string | undefined
}, never, Scope.Scope> =>
  Effect.gen(function*() {
    const tabs = new Map<string, TabSummary>()
    let selectedTabId = options.initialTabId
    let followFocused = options.followFocused === true
    let connected = false
    let lastSeen: number | undefined
    let reqSeq = 0
    const pendingDiffs = new Map<string, { readonly fromSeq: number; readonly toSeq: number }>()

    const notifyTabs = () => {
      const list = Array.from(tabs.values()).sort((a, b) => Number(b.focused) - Number(a.focused) || b.lastSeen - a.lastSeen)
      callbacks.onTabsChanged(list, selectedTabId, connected, lastSeen)
    }

    const claim = Effect.fnUntraced(function*(tabId: string) {
      yield* port.send({ _tag: "PopoutClaim", popoutId: options.popoutId, tabId })
      yield* port.send({ _tag: "RequestHistory", popoutId: options.popoutId, tabId })
    })
    const withSelected = (send: (tabId: string) => Effect.Effect<void>) =>
      Option.match(Option.fromUndefinedOr(selectedTabId), { onNone: () => Effect.void, onSome: send })
    const release = Effect.suspend(() =>
      withSelected((tabId) => port.send({ _tag: "PopoutRelease", popoutId: options.popoutId, tabId })))

    const selectTab = Effect.fnUntraced(function*(tabId: string) {
      yield* Effect.when(release, Effect.sync(() => selectedTabId !== tabId))
      pendingDiffs.clear()
      selectedTabId = tabId
      connected = tabs.has(tabId)
      lastSeen = tabs.get(tabId)?.lastSeen
      notifyTabs()
      yield* claim(tabId)
    })

    const whenSelected = <A>(tabId: string, effect: Effect.Effect<A>): Effect.Effect<void> =>
      Effect.when(effect, Effect.sync(() => tabId === selectedTabId)).pipe(Effect.asVoid)

    const sendCommand = (command: BridgeCommand) =>
      withSelected((tabId) => port.send({ _tag: "Command", tabId, command }))

    const requestDiff = (fromSeq: number, toSeq: number) => withSelected((tabId) => {
      const requestId = `${options.popoutId}:diff-${++reqSeq}`
      pendingDiffs.set(requestId, { fromSeq, toSeq })
      return port.send({ _tag: "DiffRequest", popoutId: options.popoutId, tabId, requestId, fromSeq, toSeq })
    })

    const requestSimulate = (keys: ReadonlyArray<string>) => withSelected((tabId) => {
      const requestId = `${options.popoutId}:sim-${++reqSeq}`
      return port.send({ _tag: "SimulateRequest", popoutId: options.popoutId, tabId, requestId, keys: [...keys] })
    })

    yield* Effect.forkScoped(
      Stream.runForEach(yield* port.subscribe, (message) =>
        Match.valueTags(message, {
          Hello: ({ tab }) =>
            Effect.gen(function*() {
              const wasSameDisconnected = tab.tabId === selectedTabId && !connected
              // While discovering tabs, another app can answer before the opener.
              // Only replace a missing target after a real disconnection.
              const shouldAutoReconnect = !connected && lastSeen !== undefined && tabs.size === 0
              tabs.set(tab.tabId, tab)
              const follow = followFocused && tab.focused && tab.tabId !== selectedTabId
              yield* Bool.match(selectedTabId === undefined || shouldAutoReconnect || wasSameDisconnected || follow, {
                onTrue: () => selectTab(tab.tabId),
                onFalse: () => whenSelected(tab.tabId, Effect.sync(() => {
                  connected = true
                  lastSeen = tab.lastSeen
                })).pipe(Effect.andThen(Effect.sync(notifyTabs))),
              })
            }),
          Bye: ({ tabId }) =>
            Effect.gen(function*() {
              const now = yield* Clock.currentTimeMillis
              tabs.delete(tabId)
              yield* whenSelected(tabId, Effect.sync(() => {
                connected = false
                lastSeen = now
                pendingDiffs.clear()
              }))
              notifyTabs()
            }),
          DockBack: ({ tabId }) => whenSelected(tabId, Effect.sync(() => callbacks.onDockBack())),
          History: ({ tabId, events, snapshot }) =>
            whenSelected(tabId, Effect.sync(() => {
              connected = true
              callbacks.onHistory(events, snapshot)
              notifyTabs()
            })),
          Event: ({ tabId, event }) =>
            whenSelected(tabId, Effect.sync(() => {
              connected = true
              callbacks.onEvent(event)
            })),
          Snapshot: ({ tabId, snapshot }) =>
            whenSelected(tabId, Effect.sync(() => {
              connected = true
              callbacks.onSnapshot(snapshot)
            })),
          DiffResponse: ({ tabId, requestId, diffs }) =>
            whenSelected(tabId, Effect.sync(() => {
              const request = pendingDiffs.get(requestId)
              pendingDiffs.delete(requestId)
              Option.match(Option.fromUndefinedOr(request), {
                onNone: constVoid,
                onSome: ({ fromSeq, toSeq }) => callbacks.onDiff(fromSeq, toSeq, diffs),
              })
            })),
          SimulateResponse: ({ tabId, requestId, impacted }) =>
            whenSelected(tabId, Effect.when(
              Effect.sync(() => callbacks.onImpacted(impacted)),
              Effect.sync(() => requestId.startsWith(`${options.popoutId}:sim-`)),
            )),
          ElementPicked: ({ tabId, info }) =>
            whenSelected(tabId, Effect.sync(() => callbacks.onPicked?.(info))),
          Discover: () => Effect.void,
          PopoutClaim: () => Effect.void,
          PopoutRelease: () => Effect.void,
          RequestHistory: () => Effect.void,
          InstanceRequest: () => Effect.void,
          RevealInstance: () => Effect.void,
          HighlightAncestor: () => Effect.void,
          AncestorVisibility: ({ tabId, popoutId, handleId, status }) =>
            whenSelected(tabId, Effect.when(
              Effect.sync(() => callbacks.onVisibility?.(handleId, status)),
              Effect.sync(() => popoutId === options.popoutId && connected),
            )),
          InstanceResponse: ({ tabId, popoutId, snapshot }) =>
            whenSelected(tabId, Effect.when(
              Effect.sync(() => callbacks.onInstances?.(snapshot)),
              Effect.sync(() => popoutId === options.popoutId && connected),
            )),
          DiffRequest: () => Effect.void,
          SimulateRequest: () => Effect.void,
          Command: () => Effect.void,
        })),
    )

    yield* port.send({ _tag: "Discover", popoutId: options.popoutId })
    yield* withSelected(claim)
    yield* Effect.addFinalizer(() => release)

    return {
      selectTab,
      setFollowFocused: (follow: boolean) => {
        followFocused = follow
        notifyTabs()
      },
      sendCommand,
      highlightAncestor: request => withSelected(tabId =>
        port.send({ _tag: "HighlightAncestor", tabId, popoutId: options.popoutId, request })),
      requestDiff,
      requestInstances: Effect.suspend(() =>
        Option.match(Option.fromUndefinedOr(selectedTabId), {
          onNone: () => Effect.void,
          onSome: (tabId) => port.send({ _tag: "InstanceRequest", tabId, popoutId: options.popoutId }),
        })),
      revealInstance: (handleId) =>
        Option.match(Option.fromUndefinedOr(selectedTabId), {
          onNone: () => Effect.void,
          onSome: (tabId) => port.send({ _tag: "RevealInstance", tabId, handleId }),
        }),
      requestSimulate,
      release,
      getSelectedTabId: () => selectedTabId,
    }
  })
