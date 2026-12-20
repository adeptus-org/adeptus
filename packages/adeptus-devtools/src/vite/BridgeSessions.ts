import { randomUUID } from "node:crypto"
import { Boolean as Bool, Deferred, Effect, Exit, Match, MutableRef, Option, Schema } from "effect"
import { constFalse } from "effect/Function"
import { Inspector, Journal, type Replay } from "@adeptus/core"
import {
  BRIDGE_EVENTS,
  BridgeFrame,
  BridgeReply,
  ConsoleEntry,
  type BridgeCommand,
  type BridgeQuery,
} from "../BridgeProtocol"
import { journalEvents, journalPage } from "../JournalPage"
import { withoutActionFields } from "../Metadata"
import { streamChaos, type Streams } from "./StreamChaos"

const { RouterInspectionSnapshot } = Inspector
const { RouterEvent } = Journal
type RouterInspectionSnapshot = Inspector.RouterInspectionSnapshot
type RouterEvent = Journal.RouterEvent
type Recording = Replay.Recording

const decodeFrame = Schema.decodeUnknownOption(BridgeFrame)
const decodeEvent = Schema.decodeUnknownOption(Schema.toCodecJson(RouterEvent))
const decodeSnapshot = Schema.decodeUnknownOption(Schema.toCodecJson(RouterInspectionSnapshot))
const decodeConsole = Schema.decodeUnknownOption(ConsoleEntry)
const decodeReply = Schema.decodeUnknownOption(BridgeReply)

/**
 * How many events a bridge store keeps.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface BridgeStoreOptions {
  /** The most events kept, 2,000 by default: older ones are dropped first. */
  readonly maxEvents?: number | undefined
}

const maxConsole = 200
const maxReplies = 20

/**
 * In-memory store for the Vite devtools bridge: keeps a bounded ring buffer of live
 * browser `RouterEvent`s, the latest `RouterInspectionSnapshot`, the page's latest
 * errors and warnings, and the answers to pending queries.
 *
 * Each push decodes its payload and says whether it was accepted; a payload that does
 * not decode is ignored. It keeps the latest 200 console entries and 20 replies.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const createBridgeStore = (options: BridgeStoreOptions = {}) => {
  const maxEvents = Math.max(1, options.maxEvents ?? 2_000)
  const events: Array<RouterEvent> = []
  const logs: Array<ConsoleEntry> = []
  const replies = new Map<string, BridgeReply["result"]>()
  let cursor = 0
  let snapshots = 0
  let snapshot: RouterInspectionSnapshot | null = null
  // Completed, then replaced, on every accepted message: a waiter captures the
  // current one before it looks, so nothing that arrives after it looked is missed.
  const changed = MutableRef.make(Deferred.makeUnsafe<void>())
  const notify = () => {
    const done = MutableRef.get(changed)
    MutableRef.set(changed, Deferred.makeUnsafe<void>())
    Deferred.doneUnsafe(done, Exit.void)
  }
  const accepted = () => {
    notify()
    return true
  }

  const pushEvent = (raw: unknown): boolean =>
    Option.match(decodeEvent(raw), {
      onNone: constFalse,
      onSome: (event) => {
        events.push(withoutActionFields(event))
        cursor++
        if (events.length > maxEvents) events.splice(0, events.length - maxEvents)
        return accepted()
      },
    })

  const setSnapshot = (raw: unknown): boolean =>
    Option.match(decodeSnapshot(raw), {
      onNone: constFalse,
      onSome: (value) => {
        snapshot = value
        snapshots++
        return accepted()
      },
    })

  const pushConsole = (raw: unknown): boolean =>
    Option.match(decodeConsole(raw), {
      onNone: constFalse,
      onSome: (entry) => {
        logs.push(entry)
        if (logs.length > maxConsole) logs.splice(0, logs.length - maxConsole)
        return accepted()
      },
    })

  const setReply = (raw: unknown): boolean =>
    Option.match(decodeReply(raw), {
      onNone: constFalse,
      onSome: ({ id, result }) => {
        replies.set(id, result)
        // Answers nobody waits for any more are dropped oldest first.
        for (const stale of Array.from(replies.keys()).slice(0, Math.max(0, replies.size - maxReplies)))
          replies.delete(stale)
        return accepted()
      },
    })

  /** Waits until `find` sees what it looks for in this store. */
  const waitFor = <A>(find: () => Option.Option<A>): Effect.Effect<A> =>
    Effect.suspend(() => {
      const next = MutableRef.get(changed)
      return Option.match(find(), {
        onSome: Effect.succeed,
        onNone: () => Effect.andThen(Deferred.await(next), waitFor(find)),
      })
    })

  /** Waits for the answer to a query, and forgets it once read. */
  const takeReply = (id: string) =>
    waitFor(() => Option.fromUndefinedOr(replies.get(id))).pipe(Effect.ensuring(Effect.sync(() => replies.delete(id))))

  const getEvents = (since?: number, limit?: number) => journalEvents(events, since, limit)
  const readJournal = (after?: number, limit?: number, since?: number) =>
    journalPage(events, cursor, after, limit, since)

  const getSnapshot = () => snapshot
  /** How many snapshots arrived: one taken after a request has a greater count. */
  const snapshotCount = () => snapshots
  /** How many events arrived, including ones the ring buffer has since dropped. */
  const position = () => cursor
  const getConsole = (): ReadonlyArray<ConsoleEntry> => [...logs]

  const getRecording = (): Recording => {
    const first = events.find((e) => e._tag === "NavigationStarted")
    return { start: first?.href ?? snapshot?.href ?? "/", events: [...events] }
  }

  const clear = () => {
    events.length = 0
    logs.length = 0
  }

  return {
    pushEvent,
    setSnapshot,
    pushConsole,
    setReply,
    waitFor,
    takeReply,
    getEvents,
    readJournal,
    getSnapshot,
    snapshotCount,
    position,
    getConsole,
    getRecording,
    clear,
  }
}

/**
 * The store of one browser tab on the dev server: its events, snapshot, console and
 * replies, and the waits on them.
 *
 * @since 0.1.0
 * @category DevTools
 */
export type BridgeStore = ReturnType<typeof createBridgeStore>

export interface Client {
  readonly socket: { readonly readyState: number; once(event: "close", listener: () => void): void }
  send(event: string, payload: unknown): void
}

export interface BridgeTab {
  readonly streams: Streams | undefined
  readonly tabId: string
  readonly store: BridgeStore
  readonly dispatch: (command: BridgeCommand) => boolean
  readonly ask: (query: BridgeQuery) => boolean
}

/** A copied browser tab can inherit the same sessionStorage id. Keep separate
 * stores by socket as well as by id, and never broadcast a command. */
export const createBridgeSessions = (options: BridgeStoreOptions = {}) => {
  const tabs = new Map<string, BridgeTab>()
  const peers = new WeakMap<Client, Map<string | undefined, BridgeTab>>()

  const remove = (tab: BridgeTab) => {
    tab.streams?.dispose()
    tabs.delete(tab.tabId)
  }
  const streams = (id: string) => Array.from(tabs.values()).find((tab) => tab.streams?.id === id)?.streams
  const register = (client: Client, id: string | undefined, store: BridgeStore, streamId: string | undefined) => {
    const peer = peers.get(client) ?? new Map<string | undefined, BridgeTab>()
    if (!peers.has(client)) {
      peers.set(client, peer)
      client.socket.once("close", () => {
        for (const tab of peer.values()) remove(tab)
        peer.clear()
      })
    }
    const address = Option.fromUndefinedOr(id)
    const tabId = Option.getOrElse(
      Option.filter(address, (key) => !tabs.has(key)),
      () => `tab-${randomUUID()}`,
    )
    const send = Option.liftThrowable((event: string, message: unknown) =>
      client.send(
        event,
        Option.match(address, {
          onNone: () => message,
          onSome: (key) => ({ tabId: key, payload: message }),
        }),
      ),
    )
    const live = () => client.socket.readyState === 1 && tabs.get(tabId) === tab
    const tab: BridgeTab = {
      streams: streamId && !streams(streamId) ? streamChaos(streamId) : undefined,
      tabId,
      store,
      dispatch: (command) => live() && Option.isSome(send(BRIDGE_EVENTS.command, command)),
      ask: (query) => live() && Option.isSome(send(BRIDGE_EVENTS.query, query)),
    }
    peer.set(id, tab)
    tabs.set(tabId, tab)
  }

  const accept = (store: BridgeStore, name: string, payload: unknown) =>
    Match.value(name).pipe(
      Match.when(BRIDGE_EVENTS.event, () => store.pushEvent(payload)),
      Match.when(BRIDGE_EVENTS.snapshot, () => store.setSnapshot(payload)),
      Match.when(BRIDGE_EVENTS.console, () => store.pushConsole(payload)),
      Match.when(BRIDGE_EVENTS.reply, () => store.setReply(payload)),
      Match.orElse(constFalse),
    )

  const receive = (client: Client, name: string, data: unknown) => {
    // Unframed events from older clients are isolated by their Vite socket.
    const { tabId, payload, streamId } = Option.getOrElse(decodeFrame(data), () => ({
      tabId: undefined,
      payload: data,
      streamId: undefined,
    }))
    const peer = peers.get(client)
    const current = peer?.get(tabId)
    if (name === BRIDGE_EVENTS.disconnect) {
      if (current) {
        peer?.delete(tabId)
        remove(current)
      }
      return
    }
    const store = current?.store ?? createBridgeStore(options)
    if (accept(store, name, payload) && !current) register(client, tabId, store, streamId)
  }

  const listTabs = () =>
    Array.from(tabs.values(), ({ tabId, store }) => ({ tabId, href: store.getSnapshot()?.href ?? null }))

  const ambiguous = "Multiple router tabs connected. Specify tabId."
  const select = (id?: string): { tab: BridgeTab } | { status: number; error: string } =>
    Match.value(tabs.size).pipe(
      Match.when(0, () => ({ status: 503, error: "No live router tabs connected" })),
      Match.when(
        (count) => id === undefined && count > 1,
        () => ({ status: 409, error: ambiguous }),
      ),
      Match.orElse(() => {
        const selected = Option.match(Option.fromUndefinedOr(id), {
          onNone: () => tabs.values().next().value,
          onSome: (tabId) => tabs.get(tabId),
        })
        return Option.match(Option.fromUndefinedOr(selected), {
          onSome: (tab) => ({ tab }),
          onNone: () => ({ status: 404, error: "Unknown router tabId" }),
        })
      }),
    )

  // Preserve the direct single-tab BridgeStore API of attachDevtoolsBridge.
  const empty = createBridgeStore(options)
  const single = () =>
    Bool.match(tabs.size > 1, {
      onTrue: () => {
        throw new Error(ambiguous)
      },
      onFalse: () => tabs.values().next().value?.store ?? empty,
    })
  const store: BridgeStore = {
    pushEvent: (raw) => single().pushEvent(raw),
    setSnapshot: (raw) => single().setSnapshot(raw),
    pushConsole: (raw) => single().pushConsole(raw),
    setReply: (raw) => single().setReply(raw),
    waitFor: (find) => Effect.suspend(() => single().waitFor(find)),
    takeReply: (id) => Effect.suspend(() => single().takeReply(id)),
    getEvents: (...args) => single().getEvents(...args),
    readJournal: (...args) => single().readJournal(...args),
    getSnapshot: () => single().getSnapshot(),
    snapshotCount: () => single().snapshotCount(),
    position: () => single().position(),
    getConsole: () => single().getConsole(),
    getRecording: () => single().getRecording(),
    clear: () => single().clear(),
  }
  return {
    receive,
    listTabs,
    select,
    store,
    streams,
    dispose: () => {
      for (const tab of tabs.values()) remove(tab)
    },
  }
}

export type BridgeSessions = ReturnType<typeof createBridgeSessions>
