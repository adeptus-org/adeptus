/**
 * The `BroadcastChannel` between app tabs and pop-out DevTools windows of one origin:
 * a port to send and receive `ChannelMessage`s, and the two ends that speak over it.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { Clock, Effect, Match, MutableRef, Option, PubSub, Ref, Result, Schema, Scope, Stream } from "effect"
import type { Inspector, Journal } from "@adeptus/core"
import type { BridgeCommand } from "./BridgeProtocol"
import * as Commands from "./Commands"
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
 *
 * @since 0.1.0
 * @category DevTools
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

/**
 * Opens a scoped `ChannelPort` over the browser's native `BroadcastChannel` API.
 *
 * Succeeds with `None` when the host has no `BroadcastChannel`. Messages that do not
 * decode as a `ChannelMessage` are dropped. Closing the scope closes the channel.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const openBroadcast = (
  name: string = DEFAULT_CHANNEL_NAME,
  host: BroadcastHost = globalThis,
): Effect.Effect<Option.Option<ChannelPort>, never, Scope.Scope> =>
  Option.match(Option.fromUndefinedOr(host.BroadcastChannel), {
    onNone: () => Effect.succeed(Option.none()),
    onSome: (Ctor) =>
      Effect.gen(function* () {
        const pubsub = yield* PubSub.unbounded<ChannelMessage>()
        const channel = yield* Effect.acquireRelease(
          Effect.sync(() => {
            const bc = new Ctor(name)
            const onMessage = (event: { readonly data: unknown }) => {
              const message = decodeMessage(event.data)
              if (Option.isSome(message)) PubSub.publishUnsafe(pubsub, message.value)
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
                if (!(error instanceof DOMException && error.name === "InvalidStateError"))
                  console.warn("[adeptus-devtools] Failed to post BroadcastChannel message:", message._tag, error)
              }
            }),
          subscribe: Effect.map(PubSub.subscribe(pubsub), Stream.fromSubscription),
        })
      }),
  })

/**
 * In-memory multi-peer BroadcastChannel hub for deterministic tests: every message
 * published by one peer is delivered (Schema-encoded and decoded) to all *other* peers.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const makeMemoryHub = Effect.gen(function* () {
  const bus = yield* PubSub.unbounded<{ readonly sender: symbol; readonly raw: unknown }>()
  const peer = (): ChannelPort => {
    const id = Symbol("peer")
    return {
      send: (message) => PubSub.publish(bus, { sender: id, raw: encodeMessage(message) }).pipe(Effect.asVoid),
      subscribe: Effect.map(PubSub.subscribe(bus), (subscription) =>
        Stream.fromSubscription(subscription).pipe(
          Stream.filter((envelope) => envelope.sender !== id),
          Stream.filterMap((envelope) =>
            Option.match(decodeMessage(envelope.raw), {
              onNone: () => Result.failVoid,
              onSome: Result.succeed,
            }),
          ),
        ),
      ),
    }
  }
  return { peer }
})

/**
 * What an app tab gives `attachAppTab`: its id, how to read its summary, events,
 * router and instances, and what to do for commands and claims from pop-outs.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface AppTabOptions {
  readonly tabId: string
  readonly getSummary: () => Effect.Effect<TabSummary>
  readonly getInstances?: Effect.Effect<InstanceSnapshot>
  readonly revealInstance?: (handleId: string) => void
  readonly highlightAncestor?: (request: HighlightRequest) => void
  readonly getEvents: () => Effect.Effect<ReadonlyArray<RouterEvent>>
  readonly getHandle: () => Option.Option<RouterHandle>
  /** What the tab does for a command beside its router. */
  readonly tools: Commands.TabTools
  readonly onCommandSnapshot?: (snapshot: RouterInspectionSnapshot) => void
  readonly onClaimedChange: (claimed: boolean) => void
}

/**
 * Attaches an app tab to a `ChannelPort`: advertises presence (`Hello`/`Bye`), streams
 * events & snapshots, answers history/diff/simulate queries, and executes remote commands.
 *
 * Closing the scope sends `Bye`.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const attachAppTab = (
  port: ChannelPort,
  options: AppTabOptions,
): Effect.Effect<
  {
    readonly tabId: string
    readonly announce: Effect.Effect<void>
    readonly sendEvent: (event: RouterEvent) => Effect.Effect<void>
    readonly sendSnapshot: (snapshot: RouterInspectionSnapshot) => Effect.Effect<void>
    readonly sendPicked: (info: PickedElementInfo) => Effect.Effect<void>
    readonly sendVisibility: (handleId: string, status: HighlightStatus) => Effect.Effect<void>
    readonly dockBack: Effect.Effect<void>
  },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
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
      if (active) options.highlightAncestor?.(Array.from(targets.values()).at(-1) ?? { _tag: "Clear" })
    }
    const highlight = (popoutId: string, request: HighlightRequest) =>
      Match.valueTags(request, {
        Show: (target) => {
          targets.delete(popoutId)
          targets.set(popoutId, target)
          options.highlightAncestor?.(target)
        },
        ScrollIntoView: (target) => {
          if (owner() === popoutId) options.highlightAncestor?.(target)
        },
        Clear: () => releaseHighlight(popoutId),
      })
    const sendVisibility = (handleId: string, status: HighlightStatus) =>
      Option.match(Option.fromUndefinedOr(owner()), {
        onNone: () => Effect.void,
        onSome: (popoutId) =>
          port.send({ _tag: "AncestorVisibility", tabId: options.tabId, popoutId, handleId, status }),
      })

    const announce: Effect.Effect<void> = Effect.flatMap(options.getSummary(), (tab) =>
      port.send({ _tag: "Hello", tab }),
    )
    const sendEvent = (event: RouterEvent) =>
      port.send({ _tag: "Event", tabId: options.tabId, event: withoutActionFields(event) })
    const sendSnapshot = (snapshot: RouterInspectionSnapshot) =>
      port.send({ _tag: "Snapshot", tabId: options.tabId, snapshot })
    const sendPicked = (info: PickedElementInfo) => port.send({ _tag: "ElementPicked", tabId: options.tabId, info })
    const dockBack = Effect.gen(function* () {
      targets.clear()
      MutableRef.set(claimants, new Set())
      updateClaimed()
      yield* port.send({ _tag: "DockBack", tabId: options.tabId })
    })

    const runCommand = (command: BridgeCommand): Effect.Effect<void> =>
      Option.match(options.getHandle(), {
        onNone: () => Effect.void,
        onSome: (handle) =>
          Commands.run(
            handle,
            options.tools,
          )(command).pipe(
            Effect.andThen(
              Option.match(Option.fromUndefinedOr(handle.inspect), {
                onNone: () => Effect.void,
                onSome: (inspect) =>
                  Effect.flatMap(inspect, (snapshot) => {
                    options.onCommandSnapshot?.(snapshot)
                    return sendSnapshot(snapshot)
                  }),
              }),
            ),
            Effect.andThen(announce),
          ),
      })

    const incoming = Stream.filter(
      yield* port.subscribe,
      (message) => !("tabId" in message) || message.tabId === options.tabId,
    )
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
            return Effect.gen(function* () {
              const snapshot = yield* Option.match(options.getHandle(), {
                onNone: () => Effect.succeed<RouterInspectionSnapshot | null>(null),
                onSome: (handle) => handle.inspect ?? Effect.succeed<RouterInspectionSnapshot | null>(null),
              })
              // Events sent while inspection was suspended must also be in
              // the replacement history the receiver is about to install.
              const events = yield* options.getEvents()
              yield* port.send({
                _tag: "History",
                tabId: options.tabId,
                events: events.map(withoutActionFields),
                snapshot,
              })
            })
          },
          InstanceRequest: ({ tabId, popoutId }) =>
            Effect.flatMap(options.getInstances ?? Effect.succeed(null), (snapshot) =>
              port.send({ _tag: "InstanceResponse", tabId, popoutId, snapshot }),
            ),
          RevealInstance: ({ handleId }) => Effect.sync(() => options.revealInstance?.(handleId)),
          HighlightAncestor: ({ popoutId, request }) =>
            Effect.when(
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
                Effect.flatMap(handle.simulateInvalidate?.(keys) ?? Effect.succeed([...keys]), (impacted) =>
                  port.send({ _tag: "SimulateResponse", tabId: options.tabId, requestId, impacted: [...impacted] }),
                ),
            })
          },
          // A when-ready navigation can be held indefinitely. Keep processing
          // highlights, releases and Lab controls while the router is waiting.
          Command: ({ command }) =>
            Match.value(command).pipe(
              Match.tag("Navigate", "Reload", "Back", "Forward", (navigation) =>
                Effect.asVoid(Effect.forkIn(runCommand(navigation), scope, { startImmediately: true })),
              ),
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
        }),
      ),
    )

    yield* announce
    yield* Effect.addFinalizer(() => port.send({ _tag: "Bye", tabId: options.tabId }))

    return { tabId: options.tabId, announce, sendEvent, sendSnapshot, sendPicked, sendVisibility, dockBack }
  })

/**
 * What `attachPopout` calls as the app tabs speak: their list, the selected tab's
 * history, events, snapshots, diffs and picks, and a request to dock back.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface PopoutCallbacks {
  readonly onTabsChanged: (
    tabs: ReadonlyArray<TabSummary>,
    selectedTabId: string | undefined,
    connected: boolean,
    lastSeen: number | undefined,
  ) => void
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

/** What a pop-out knows of the app tabs and the one it inspects. */
interface PopoutState {
  readonly tabs: ReadonlyMap<string, TabSummary>
  readonly selectedTabId: string | undefined
  readonly followFocused: boolean
  readonly connected: boolean
  readonly lastSeen: number | undefined
  /** Numbers this pop-out's requests, so it knows its own answers. */
  readonly requests: number
  readonly pendingDiffs: ReadonlyMap<string, { readonly fromSeq: number; readonly toSeq: number }>
}

const withEntry = <K, V>(map: ReadonlyMap<K, V>, key: K, value: V): ReadonlyMap<K, V> => new Map(map).set(key, value)
const withoutEntry = <K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> => {
  const next = new Map(map)
  next.delete(key)
  return next
}

/**
 * Attaches a pop-out devtools window to a `ChannelPort`: discovers open app tabs,
 * manages tab selection + "Follow the focused tab", detects connection loss while
 * preserving the kept journal, and forwards commands back to the active tab.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const attachPopout = (
  port: ChannelPort,
  callbacks: PopoutCallbacks,
  options: {
    readonly popoutId: string
    readonly initialTabId?: string | undefined
    readonly followFocused?: boolean | undefined
  },
): Effect.Effect<
  {
    readonly selectTab: (tabId: string) => Effect.Effect<void>
    readonly setFollowFocused: (follow: boolean) => Effect.Effect<void>
    readonly sendCommand: (command: BridgeCommand) => Effect.Effect<void>
    readonly requestDiff: (fromSeq: number, toSeq: number) => Effect.Effect<void>
    readonly requestInstances: Effect.Effect<void>
    readonly revealInstance: (handleId: string) => Effect.Effect<void>
    readonly highlightAncestor: (request: HighlightRequest) => Effect.Effect<void>
    readonly requestSimulate: (keys: ReadonlyArray<string>) => Effect.Effect<void>
    readonly release: Effect.Effect<void>
    readonly selectedTabId: Effect.Effect<Option.Option<string>>
  },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const state = yield* Ref.make<PopoutState>({
      tabs: new Map(),
      selectedTabId: options.initialTabId,
      followFocused: options.followFocused === true,
      connected: false,
      lastSeen: undefined,
      requests: 0,
      pendingDiffs: new Map(),
    })
    const update = (f: (current: PopoutState) => Partial<PopoutState>) =>
      Ref.update(state, (current) => ({ ...current, ...f(current) }))

    const notifyTabs = Effect.flatMap(Ref.get(state), ({ tabs, selectedTabId, connected, lastSeen }) =>
      Effect.sync(() => {
        const list = Array.from(tabs.values()).sort(
          (a, b) => Number(b.focused) - Number(a.focused) || b.lastSeen - a.lastSeen,
        )
        callbacks.onTabsChanged(list, selectedTabId, connected, lastSeen)
      }),
    )

    const claim = Effect.fnUntraced(function* (tabId: string) {
      yield* port.send({ _tag: "PopoutClaim", popoutId: options.popoutId, tabId })
      yield* port.send({ _tag: "RequestHistory", popoutId: options.popoutId, tabId })
    })
    const selectedTabId = Effect.map(Ref.get(state), (current) => Option.fromUndefinedOr(current.selectedTabId))
    const withSelected = (send: (tabId: string) => Effect.Effect<void>) =>
      Effect.flatMap(selectedTabId, Option.match({ onNone: () => Effect.void, onSome: send }))
    const release = withSelected((tabId) => port.send({ _tag: "PopoutRelease", popoutId: options.popoutId, tabId }))

    const selectTab = Effect.fnUntraced(function* (tabId: string) {
      const current = yield* Ref.get(state)
      if (current.selectedTabId !== tabId) yield* release
      yield* update(({ tabs }) => ({
        pendingDiffs: new Map(),
        selectedTabId: tabId,
        connected: tabs.has(tabId),
        lastSeen: tabs.get(tabId)?.lastSeen,
      }))
      yield* notifyTabs
      yield* claim(tabId)
    })

    /** Runs `effect` only for a message from the selected tab. */
    const whenSelected = <A>(tabId: string, effect: Effect.Effect<A>): Effect.Effect<void> =>
      Effect.flatMap(Ref.get(state), (current) =>
        current.selectedTabId === tabId ? Effect.asVoid(effect) : Effect.void,
      )
    /** Runs `effect` for the selected tab while it is connected. */
    const whenConnected = (effect: Effect.Effect<void>) =>
      Effect.flatMap(Ref.get(state), (current) => (current.connected ? effect : Effect.void))
    const nextRequest = (kind: string) =>
      Ref.modify(
        state,
        (current) =>
          [
            `${options.popoutId}:${kind}-${current.requests + 1}`,
            { ...current, requests: current.requests + 1 },
          ] as const,
      )

    const sendCommand = (command: BridgeCommand) =>
      withSelected((tabId) => port.send({ _tag: "Command", tabId, command }))

    const requestDiff = (fromSeq: number, toSeq: number) =>
      withSelected((tabId) =>
        Effect.gen(function* () {
          const requestId = yield* nextRequest("diff")
          yield* update(({ pendingDiffs }) => ({
            pendingDiffs: withEntry(pendingDiffs, requestId, { fromSeq, toSeq }),
          }))
          yield* port.send({ _tag: "DiffRequest", popoutId: options.popoutId, tabId, requestId, fromSeq, toSeq })
        }),
      )

    const requestSimulate = (keys: ReadonlyArray<string>) =>
      withSelected((tabId) =>
        Effect.flatMap(nextRequest("sim"), (requestId) =>
          port.send({ _tag: "SimulateRequest", popoutId: options.popoutId, tabId, requestId, keys: [...keys] }),
        ),
      )

    const connect = (tabId: string, at: Option.Option<number>) =>
      whenSelected(
        tabId,
        update(({ lastSeen }) => ({
          connected: true,
          lastSeen: Option.getOrElse(at, () => lastSeen),
        })),
      )

    yield* Effect.forkScoped(
      Stream.runForEach(yield* port.subscribe, (message) =>
        Match.valueTags(message, {
          Hello: ({ tab }) =>
            Effect.gen(function* () {
              const current = yield* Ref.get(state)
              const wasSameDisconnected = tab.tabId === current.selectedTabId && !current.connected
              // While discovering tabs, another app can answer before the opener.
              // Only replace a missing target after a real disconnection.
              const shouldAutoReconnect =
                !current.connected && current.lastSeen !== undefined && current.tabs.size === 0
              yield* update(({ tabs }) => ({ tabs: withEntry(tabs, tab.tabId, tab) }))
              const follow = current.followFocused && tab.focused && tab.tabId !== current.selectedTabId
              if (current.selectedTabId === undefined || shouldAutoReconnect || wasSameDisconnected || follow) {
                return yield* selectTab(tab.tabId)
              }
              yield* connect(tab.tabId, Option.some(tab.lastSeen))
              yield* notifyTabs
            }),
          Bye: ({ tabId }) =>
            Effect.gen(function* () {
              const now = yield* Clock.currentTimeMillis
              yield* update(({ tabs }) => ({ tabs: withoutEntry(tabs, tabId) }))
              yield* whenSelected(
                tabId,
                update(() => ({ connected: false, lastSeen: now, pendingDiffs: new Map() })),
              )
              yield* notifyTabs
            }),
          DockBack: ({ tabId }) =>
            whenSelected(
              tabId,
              Effect.sync(() => callbacks.onDockBack()),
            ),
          History: ({ tabId, events, snapshot }) =>
            whenSelected(
              tabId,
              Effect.andThen(
                connect(tabId, Option.none()),
                Effect.andThen(
                  Effect.sync(() => callbacks.onHistory(events, snapshot)),
                  notifyTabs,
                ),
              ),
            ),
          Event: ({ tabId, event }) =>
            whenSelected(
              tabId,
              Effect.andThen(
                connect(tabId, Option.none()),
                Effect.sync(() => callbacks.onEvent(event)),
              ),
            ),
          Snapshot: ({ tabId, snapshot }) =>
            whenSelected(
              tabId,
              Effect.andThen(
                connect(tabId, Option.none()),
                Effect.sync(() => callbacks.onSnapshot(snapshot)),
              ),
            ),
          DiffResponse: ({ tabId, requestId, diffs }) =>
            whenSelected(
              tabId,
              Effect.gen(function* () {
                const request = (yield* Ref.get(state)).pendingDiffs.get(requestId)
                yield* update(({ pendingDiffs }) => ({ pendingDiffs: withoutEntry(pendingDiffs, requestId) }))
                if (request !== undefined) callbacks.onDiff(request.fromSeq, request.toSeq, diffs)
              }),
            ),
          SimulateResponse: ({ tabId, requestId, impacted }) =>
            whenSelected(
              tabId,
              Effect.sync(() => {
                if (requestId.startsWith(`${options.popoutId}:sim-`)) callbacks.onImpacted(impacted)
              }),
            ),
          ElementPicked: ({ tabId, info }) =>
            whenSelected(
              tabId,
              Effect.sync(() => callbacks.onPicked?.(info)),
            ),
          Discover: () => Effect.void,
          PopoutClaim: () => Effect.void,
          PopoutRelease: () => Effect.void,
          RequestHistory: () => Effect.void,
          InstanceRequest: () => Effect.void,
          RevealInstance: () => Effect.void,
          HighlightAncestor: () => Effect.void,
          AncestorVisibility: ({ tabId, popoutId, handleId, status }) =>
            whenSelected(
              tabId,
              whenConnected(
                Effect.sync(() => {
                  if (popoutId === options.popoutId) callbacks.onVisibility?.(handleId, status)
                }),
              ),
            ),
          InstanceResponse: ({ tabId, popoutId, snapshot }) =>
            whenSelected(
              tabId,
              whenConnected(
                Effect.sync(() => {
                  if (popoutId === options.popoutId) callbacks.onInstances?.(snapshot)
                }),
              ),
            ),
          DiffRequest: () => Effect.void,
          SimulateRequest: () => Effect.void,
          Command: () => Effect.void,
        }),
      ),
    )

    yield* port.send({ _tag: "Discover", popoutId: options.popoutId })
    yield* withSelected(claim)
    yield* Effect.addFinalizer(() => release)

    return {
      selectTab,
      setFollowFocused: (follow: boolean) =>
        Effect.andThen(
          update(() => ({ followFocused: follow })),
          notifyTabs,
        ),
      sendCommand,
      highlightAncestor: (request) =>
        withSelected((tabId) => port.send({ _tag: "HighlightAncestor", tabId, popoutId: options.popoutId, request })),
      requestDiff,
      requestInstances: withSelected((tabId) =>
        port.send({ _tag: "InstanceRequest", tabId, popoutId: options.popoutId }),
      ),
      revealInstance: (handleId) => withSelected((tabId) => port.send({ _tag: "RevealInstance", tabId, handleId })),
      requestSimulate,
      release,
      selectedTabId,
    }
  })
