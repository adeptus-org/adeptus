import { Clock, Effect, Match, MutableRef, Option, PubSub, Result, Schema, Stream } from "effect"
import type { Scope } from "effect"
import type { RouterEvent } from "../core/journal/Event"
import type { RouterHandle, RouterInspectionSnapshot, StateDiffEntry } from "../core/inspector/Inspector"
import type { BridgeCommand } from "../core/inspector/BridgeProtocol"
import { ChannelMessage, DEFAULT_CHANNEL_NAME } from "../core/inspector/ChannelProtocol"
import type { PickedElementInfo, TabSummary } from "../core/inspector/ChannelProtocol"

const codec = Schema.toCodecJson(ChannelMessage)
const encodeMessage = Schema.encodeSync(codec)
const decodeMessage = Schema.decodeUnknownOption(codec)

/**
 * Abstract BroadcastChannel transport port: `openBroadcast` uses the browser's native
 * `BroadcastChannel`, while `makeMemoryHub` provides an in-memory multi-peer hub for tests.
 */
export interface ChannelPort {
  readonly send: (message: ChannelMessage) => Effect.Effect<void>
  readonly stream: Stream.Stream<ChannelMessage>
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
  host: BroadcastHost = globalThis as BroadcastHost,
): Effect.Effect<Option.Option<ChannelPort>, never, Scope.Scope> =>
  Effect.gen(function*() {
    const Ctor = host.BroadcastChannel
    if (Ctor === undefined) return Option.none()
    const pubsub = yield* PubSub.unbounded<ChannelMessage>()
    const channel = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const bc = new Ctor(name)
        const onMessage = (event: { readonly data: unknown }) => {
          const parsed = decodeMessage(event.data)
          if (Option.isSome(parsed)) PubSub.publishUnsafe(pubsub, parsed.value)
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
            if (!(error instanceof DOMException && error.name === "InvalidStateError")) {
              console.warn("[effect-router/devtools] Failed to post BroadcastChannel message:", message._tag, error)
            }
          }
        }),
      stream: Stream.fromPubSub(pubsub),
    })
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
      stream: Stream.fromPubSub(bus).pipe(
        Stream.filter((envelope) => envelope.sender !== id),
        Stream.filterMap((envelope) => Option.match(decodeMessage(envelope.raw), {
          onNone: () => Result.failVoid,
          onSome: Result.succeed,
        })),
      ),
    }
  }
  return { peer }
})

export interface AppTabOptions {
  readonly tabId: string
  readonly getSummary: () => Effect.Effect<TabSummary>
  readonly getEvents: () => Effect.Effect<ReadonlyArray<RouterEvent>>
  readonly getHandle: () => Option.Option<RouterHandle>
  readonly travel: (seq: number) => void
  readonly resume: () => void
  readonly startPick?: (() => void) | undefined
  readonly stopPick?: (() => void) | undefined
  readonly setComponentProps?: ((handleId: string, props: unknown) => void) | undefined
  readonly resetComponentProps?: ((handleId: string) => void) | undefined
  readonly setComponentFollow?: ((handleId: string, name: string, value: unknown) => void) | undefined
  readonly remountRef?: ((handleId: string) => void) | undefined
  readonly overrideRegionState?: ((handleId: string, mode: "live" | "loading" | "error") => void) | undefined
  readonly setTemplateData?: ((handleId: string, data: unknown) => void) | undefined
  readonly resetTemplateData?: ((handleId: string) => void) | undefined
  readonly overrideScreenState?: ((handleId: string, mode: "live" | "loading" | "error") => void) | undefined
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
  readonly dockBack: Effect.Effect<void>
}, never, Scope.Scope> =>
  Effect.gen(function*() {
    const claimants = MutableRef.make(new Set<string>())
    const updateClaimed = () => options.onClaimedChange(MutableRef.get(claimants).size > 0)

    const announce: Effect.Effect<void> = Effect.flatMap(options.getSummary(), (tab) => port.send({ _tag: "Hello", tab }))
    const sendEvent = (event: RouterEvent) => port.send({ _tag: "Event", tabId: options.tabId, event })
    const sendSnapshot = (snapshot: RouterInspectionSnapshot) => port.send({ _tag: "Snapshot", tabId: options.tabId, snapshot })
    const sendPicked = (info: PickedElementInfo) => port.send({ _tag: "ElementPicked", tabId: options.tabId, info })
    const dockBack = Effect.gen(function*() {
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
                onSome: (inspect) => Effect.flatMap(inspect, sendSnapshot),
              }),
            ),
            Effect.andThen(announce),
          ),
      })

    yield* Effect.forkScoped(
      Stream.runForEach(port.stream, (message) =>
        Match.valueTags(message, {
          Discover: () => announce,
          PopoutClaim: ({ popoutId, tabId }) => {
            if (tabId !== options.tabId) return Effect.void
            return Effect.sync(() => {
              const next = new Set(MutableRef.get(claimants))
              next.add(popoutId)
              MutableRef.set(claimants, next)
              updateClaimed()
            })
          },
          PopoutRelease: ({ popoutId, tabId }) => {
            if (tabId !== options.tabId) return Effect.void
            return Effect.sync(() => {
              const next = new Set(MutableRef.get(claimants))
              next.delete(popoutId)
              MutableRef.set(claimants, next)
              updateClaimed()
            })
          },
          RequestHistory: ({ tabId }) => {
            if (tabId !== options.tabId) return Effect.void
            return Effect.gen(function*() {
              const events = yield* options.getEvents()
              const snapshot = yield* Option.match(options.getHandle(), {
                onNone: () => Effect.succeed<RouterInspectionSnapshot | null>(null),
                onSome: (handle) => handle.inspect ?? Effect.succeed<RouterInspectionSnapshot | null>(null),
              })
              yield* port.send({ _tag: "History", tabId: options.tabId, events: [...events], snapshot })
            })
          },
          DiffRequest: ({ tabId, requestId, fromSeq, toSeq }) => {
            if (tabId !== options.tabId) return Effect.void
            const diffs = Option.match(options.getHandle(), {
              onNone: () => [] as ReadonlyArray<StateDiffEntry>,
              onSome: (handle) => handle.diffAt?.(fromSeq, toSeq) ?? [],
            })
            return port.send({ _tag: "DiffResponse", tabId: options.tabId, requestId, diffs: [...diffs] })
          },
          SimulateRequest: ({ tabId, requestId, keys }) => {
            if (tabId !== options.tabId) return Effect.void
            return Option.match(options.getHandle(), {
              onNone: () => port.send({ _tag: "SimulateResponse", tabId: options.tabId, requestId, impacted: [] }),
              onSome: (handle) =>
                Effect.flatMap(
                  handle.simulateInvalidate?.(keys) ?? Effect.succeed([...keys]),
                  (impacted) => port.send({ _tag: "SimulateResponse", tabId: options.tabId, requestId, impacted: [...impacted] }),
                ),
            })
          },
          Command: ({ tabId, command }) => Effect.when(runCommand(command), Effect.sync(() => tabId === options.tabId)).pipe(Effect.asVoid),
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

    // Ensure the forked subscription fiber is subscribed before announcing Hello.
    yield* Effect.yieldNow
    yield* announce
    yield* Effect.addFinalizer(() => port.send({ _tag: "Bye", tabId: options.tabId }))

    return { tabId: options.tabId, announce, sendEvent, sendSnapshot, sendPicked, dockBack }
  })

export interface PopoutCallbacks {
  readonly onTabsChanged: (tabs: ReadonlyArray<TabSummary>, selectedTabId: string | undefined, connected: boolean, lastSeen: number | undefined) => void
  readonly onHistory: (events: ReadonlyArray<RouterEvent>, snapshot: RouterInspectionSnapshot | null) => void
  readonly onEvent: (event: RouterEvent) => void
  readonly onSnapshot: (snapshot: RouterInspectionSnapshot) => void
  readonly onDiff: (fromSeq: number, toSeq: number, diffs: ReadonlyArray<StateDiffEntry>) => void
  readonly onImpacted: (keys: ReadonlyArray<string>) => void
  readonly onPicked?: ((info: PickedElementInfo) => void) | undefined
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

    const selectTab = Effect.fnUntraced(function*(tabId: string) {
      const prev = selectedTabId
      if (prev !== undefined && prev !== tabId) {
        yield* port.send({ _tag: "PopoutRelease", popoutId: options.popoutId, tabId: prev })
      }
      selectedTabId = tabId
      connected = tabs.has(tabId)
      lastSeen = tabs.get(tabId)?.lastSeen
      notifyTabs()
      yield* port.send({ _tag: "PopoutClaim", popoutId: options.popoutId, tabId })
      yield* port.send({ _tag: "RequestHistory", popoutId: options.popoutId, tabId })
    })

    const whenSelected = <A>(tabId: string, effect: Effect.Effect<A>): Effect.Effect<void> =>
      Effect.when(effect, Effect.sync(() => tabId === selectedTabId)).pipe(Effect.asVoid)

    const sendCommand = (command: BridgeCommand) =>
      Option.match(Option.fromUndefinedOr(selectedTabId), {
        onNone: () => Effect.void,
        onSome: (tabId) => port.send({ _tag: "Command", tabId, command }),
      })

    const requestDiff = (fromSeq: number, toSeq: number) => {
      if (selectedTabId === undefined) return Effect.void
      const requestId = `diff-${++reqSeq}`
      pendingDiffs.set(requestId, { fromSeq, toSeq })
      return port.send({ _tag: "DiffRequest", popoutId: options.popoutId, tabId: selectedTabId, requestId, fromSeq, toSeq })
    }

    const requestSimulate = (keys: ReadonlyArray<string>) => {
      if (selectedTabId === undefined) return Effect.void
      const requestId = `sim-${++reqSeq}`
      return port.send({ _tag: "SimulateRequest", popoutId: options.popoutId, tabId: selectedTabId, requestId, keys: [...keys] })
    }

    const release = Effect.suspend(() =>
      Option.match(Option.fromUndefinedOr(selectedTabId), {
        onNone: () => Effect.void,
        onSome: (tabId) => port.send({ _tag: "PopoutRelease", popoutId: options.popoutId, tabId }),
      }))

    yield* Effect.forkScoped(
      Stream.runForEach(port.stream, (message) =>
        Match.valueTags(message, {
          Hello: ({ tab }) =>
            Effect.gen(function*() {
              const wasSameDisconnected = tab.tabId === selectedTabId && !connected
              const shouldAutoReconnect = !connected && selectedTabId !== undefined && tabs.size === 0
              tabs.set(tab.tabId, tab)
              if (selectedTabId === undefined || shouldAutoReconnect) {
                yield* selectTab(tab.tabId)
              } else if (followFocused && tab.focused && tab.tabId !== selectedTabId) {
                yield* selectTab(tab.tabId)
              } else if (wasSameDisconnected) {
                connected = true
                lastSeen = tab.lastSeen
                yield* port.send({ _tag: "PopoutClaim", popoutId: options.popoutId, tabId: tab.tabId })
                yield* port.send({ _tag: "RequestHistory", popoutId: options.popoutId, tabId: tab.tabId })
                notifyTabs()
              } else {
                if (tab.tabId === selectedTabId) {
                  connected = true
                  lastSeen = tab.lastSeen
                }
                notifyTabs()
              }
            }),
          Bye: ({ tabId }) =>
            Effect.gen(function*() {
              const now = yield* Clock.currentTimeMillis
              tabs.delete(tabId)
              if (tabId === selectedTabId) {
                connected = false
                lastSeen = now
              }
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
          DiffResponse: ({ tabId, requestId, diffs }) => {
            if (tabId !== selectedTabId) return Effect.void
            const req = pendingDiffs.get(requestId)
            pendingDiffs.delete(requestId)
            if (req === undefined) return Effect.void
            return Effect.sync(() => callbacks.onDiff(req.fromSeq, req.toSeq, diffs))
          },
          SimulateResponse: ({ tabId, impacted }) =>
            whenSelected(tabId, Effect.sync(() => callbacks.onImpacted(impacted))),
          ElementPicked: ({ tabId, info }) =>
            whenSelected(tabId, Effect.sync(() => callbacks.onPicked?.(info))),
          Discover: () => Effect.void,
          PopoutClaim: () => Effect.void,
          PopoutRelease: () => Effect.void,
          RequestHistory: () => Effect.void,
          DiffRequest: () => Effect.void,
          SimulateRequest: () => Effect.void,
          Command: () => Effect.void,
        })),
    )

    // Ensure the forked subscription fiber is subscribed before broadcasting Discover.
    yield* Effect.yieldNow
    yield* port.send({ _tag: "Discover", popoutId: options.popoutId })
    if (selectedTabId !== undefined) {
      yield* port.send({ _tag: "PopoutClaim", popoutId: options.popoutId, tabId: selectedTabId })
      yield* port.send({ _tag: "RequestHistory", popoutId: options.popoutId, tabId: selectedTabId })
    }
    yield* Effect.addFinalizer(() => release)

    return {
      selectTab,
      setFollowFocused: (follow: boolean) => {
        followFocused = follow
        notifyTabs()
      },
      sendCommand,
      requestDiff,
      requestSimulate,
      release,
      getSelectedTabId: () => selectedTabId,
    }
  })
