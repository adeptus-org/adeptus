import { randomUUID } from "node:crypto"
import { Boolean as Bool, Match, Option, Schema } from "effect"
import { constFalse, constVoid } from "effect/Function"
import { Inspector, Journal, type Replay } from "@adeptus/core"
import { BRIDGE_EVENTS, BridgeFrame, type BridgeCommand } from "../BridgeProtocol"
import { journalEvents, journalPage } from "../JournalPage"
import { withoutActionFields } from "../Metadata"

const { RouterInspectionSnapshot } = Inspector
const { RouterEvent } = Journal
type RouterInspectionSnapshot = Inspector.RouterInspectionSnapshot
type RouterEvent = Journal.RouterEvent
type Recording = Replay.Recording

const decodeFrame = Schema.decodeUnknownOption(BridgeFrame)
const decodeEvent = Schema.decodeUnknownOption(Schema.toCodecJson(RouterEvent))
const decodeSnapshot = Schema.decodeUnknownOption(Schema.toCodecJson(RouterInspectionSnapshot))

export interface BridgeStoreOptions {
  readonly maxEvents?: number | undefined
}

/**
 * In-memory store for the Vite devtools bridge: keeps a bounded ring buffer of live
 * browser `RouterEvent`s and the latest `RouterInspectionSnapshot`.
 */
export const createBridgeStore = (options: BridgeStoreOptions = {}) => {
  const maxEvents = Math.max(1, options.maxEvents ?? 2_000)
  const events: Array<RouterEvent> = []
  let cursor = 0
  let snapshot: RouterInspectionSnapshot | null = null

  const pushEvent = (raw: unknown): boolean =>
    Option.match(decodeEvent(raw), {
      onNone: constFalse,
      onSome: (event) => {
        events.push(withoutActionFields(event))
        cursor++
        Bool.match(events.length > maxEvents, {
          onTrue: () => events.splice(0, events.length - maxEvents),
          onFalse: constVoid,
        })
        return true
      },
    })

  const setSnapshot = (raw: unknown): boolean =>
    Option.match(decodeSnapshot(raw), {
      onNone: constFalse,
      onSome: (value) => {
        snapshot = value
        return true
      },
    })

  const getEvents = (since?: number, limit?: number) => journalEvents(events, since, limit)
  const readJournal = (after?: number, limit?: number, since?: number) =>
    journalPage(events, cursor, after, limit, since)

  const getSnapshot = () => snapshot

  const getRecording = (): Recording => {
    const first = events.find((e) => e._tag === "NavigationStarted")
    return { start: first?.href ?? snapshot?.href ?? "/", events: [...events] }
  }

  const clear = () => {
    events.length = 0
  }

  return { pushEvent, setSnapshot, getEvents, readJournal, getSnapshot, getRecording, clear }
}

export type BridgeStore = ReturnType<typeof createBridgeStore>

interface Client {
  readonly socket: { readonly readyState: number; once(event: "close", listener: () => void): void }
  send(event: string, payload: unknown): void
}

export interface BridgeTab {
  readonly tabId: string
  readonly store: BridgeStore
  readonly dispatch: (command: BridgeCommand) => boolean
}

/** A copied browser tab can inherit the same sessionStorage id. Keep separate
 * stores by socket as well as by id, and never broadcast a command. */
export const createBridgeSessions = (options: BridgeStoreOptions = {}) => {
  const tabs = new Map<string, BridgeTab>()
  const peers = new WeakMap<Client, Map<string | undefined, BridgeTab>>()

  const register = (client: Client, id: string | undefined, store: BridgeStore) => {
    const peer = peers.get(client) ?? new Map<string | undefined, BridgeTab>()
    Bool.match(peers.has(client), {
      onTrue: constVoid,
      onFalse: () => {
        peers.set(client, peer)
        client.socket.once("close", () => {
          for (const tab of peer.values()) tabs.delete(tab.tabId)
          peer.clear()
        })
      },
    })
    const address = Option.fromUndefinedOr(id)
    const tabId = Option.getOrElse(
      Option.filter(address, (key) => !tabs.has(key)),
      () => `tab-${randomUUID()}`,
    )
    const send = Option.liftThrowable((command: BridgeCommand) =>
      client.send(
        BRIDGE_EVENTS.command,
        Option.match(address, {
          onNone: () => command,
          onSome: (key) => ({ tabId: key, payload: command }),
        }),
      ),
    )
    const tab: BridgeTab = {
      tabId,
      store,
      dispatch: (command) => client.socket.readyState === 1 && tabs.get(tabId) === tab && Option.isSome(send(command)),
    }
    peer.set(id, tab)
    tabs.set(tabId, tab)
  }

  const receive = (client: Client, name: string, data: unknown) => {
    // Unframed events from older clients are isolated by their Vite socket.
    const { tabId, payload } = Option.getOrElse(decodeFrame(data), () => ({ tabId: undefined, payload: data }))
    const peer = peers.get(client)
    const current = peer?.get(tabId)
    Bool.match(name === BRIDGE_EVENTS.disconnect, {
      onTrue: () =>
        Option.match(Option.fromUndefinedOr(current), {
          onNone: constVoid,
          onSome: (tab) => {
            peer?.delete(tabId)
            tabs.delete(tab.tabId)
          },
        }),
      onFalse: () => {
        const store = current?.store ?? createBridgeStore(options)
        const accepted = Bool.match(name === BRIDGE_EVENTS.event, {
          onTrue: () => store.pushEvent(payload),
          onFalse: () => store.setSnapshot(payload),
        })
        Bool.match(accepted && !current, {
          onFalse: constVoid,
          onTrue: () => register(client, tabId, store),
        })
      },
    })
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
    getEvents: (...args) => single().getEvents(...args),
    readJournal: (...args) => single().readJournal(...args),
    getSnapshot: () => single().getSnapshot(),
    getRecording: () => single().getRecording(),
    clear: () => single().clear(),
  }
  return { receive, listTabs, select, store }
}

export type BridgeSessions = ReturnType<typeof createBridgeSessions>
