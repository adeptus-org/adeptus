/**
 * The browser end of the Vite dev bridge: a tab that sends its journal, snapshots and
 * page errors over `import.meta.hot` and runs the commands the dev server sends back.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { Effect, Option, Schema } from "effect"
import { constVoid } from "effect/Function"
import { Inspector, Journal } from "@adeptus/core"
import {
  BRIDGE_EVENTS,
  BridgeCommand,
  BridgeFrame,
  BridgeQuery,
  type BridgeReply,
  type SilentLoad,
} from "./BridgeProtocol"
import * as Commands from "./Commands"
import { capture } from "./ConsoleCapture"
import { outline } from "./DomOutline"
import { withoutActionFields } from "./Metadata"

type RouterEvent = Journal.RouterEvent
type RouterHandle = Inspector.RouterHandle
type RouterInspectionSnapshot = Inspector.RouterInspectionSnapshot
const { RouterInspectionSnapshot } = Inspector
const RouterEventSchema = Journal.RouterEvent

/**
 * Minimal shape of Vite's `import.meta.hot` needed by the devtools bridge.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface ViteHotLike {
  readonly send: (event: string, data?: unknown) => void
  readonly on: (event: string, cb: (data: unknown) => void) => void
  readonly off?: (event: string, cb: (data: unknown) => void) => void
}

/** The events Vite's client gives `import.meta.hot` listeners about its own socket. */
const VITE_SOCKET = { closed: "vite:ws:disconnect", opened: "vite:ws:connect" } as const

const encodeEvent = Schema.encodeSync(Schema.toCodecJson(RouterEventSchema))
const encodeSnapshot = Schema.encodeSync(Schema.toCodecJson(RouterInspectionSnapshot))
const decodeFrame = Schema.decodeUnknownOption(BridgeFrame)
const decodeCommand = Schema.decodeUnknownOption(Schema.toCodecJson(BridgeCommand))
const decodeQuery = Schema.decodeUnknownOption(BridgeQuery)

/**
 * Connects a browser devtools session to Vite's HMR WebSocket (`import.meta.hot`),
 * forwarding journal events and live router snapshots to the dev server and running
 * remote commands from CLIs or AI agents with the tab's own interpreter.
 *
 * With a `session`, every message is framed with its tab id, and the tab also answers
 * `BridgeQuery`s and reports its page's errors and warnings. `dispose` sends
 * `BRIDGE_EVENTS.disconnect` and stops listening.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const attach = (
  hot: ViteHotLike,
  ask: (use: (handle: RouterHandle) => Effect.Effect<void>) => void,
  tools: Commands.TabTools,
  session?: {
    readonly tabId: string
    readonly streamId?: string | undefined
    /** Publish a fresh inspection to all local and remote views. */
    readonly refresh: (handle: RouterHandle) => Effect.Effect<void>
    /** The page whose structure and errors the dev server may read. */
    readonly document: Document
  },
) => {
  let disposed = false
  const active = Option.fromUndefinedOr(session)
  // Serialization errors and transient disconnects must not stop the journal reader.
  const post = Option.liftThrowable((name: string, encode: () => unknown) => {
    const payload = encode()
    hot.send(
      name,
      Option.match(active, {
        onNone: () => payload,
        onSome: ({ tabId, streamId }) => ({ tabId, payload, ...(streamId && { streamId }) }),
      }),
    )
  })
  // Vite's client says when its socket closes and opens. A message for a closed socket
  // is not sent, and Vite says so with console.error a microtask later: a session
  // reports that error with another message, which fails the same way, without end and
  // without yielding the page's thread. Firefox closes the socket as soon as the page
  // starts leaving for another document, so a page still waiting for that document's
  // answer never got it. Nothing is sent while the socket is closed.
  let connected = true
  const onSocketClosed = () => {
    connected = false
  }
  const onSocketOpened = () => {
    connected = true
  }
  const send = (name: string, encode: () => unknown) => {
    if (!disposed && connected) post(name, encode)
  }
  const sendSnapshot = (snapshot: RouterInspectionSnapshot) =>
    send(BRIDGE_EVENTS.snapshot, () => encodeSnapshot(snapshot))
  const refresh =
    session?.refresh ??
    ((handle: RouterHandle) =>
      Option.match(Option.fromUndefinedOr(handle.inspect), {
        onNone: () => Effect.void,
        onSome: (inspect) => Effect.map(inspect, sendSnapshot),
      }))
  const pushSnapshot = () => ask(refresh)
  const parse = (raw: unknown) =>
    Option.match(active, {
      onNone: () => decodeCommand(raw),
      onSome: ({ tabId }) =>
        decodeFrame(raw).pipe(
          Option.filter((frame) => frame.tabId === tabId),
          Option.flatMap((frame) => decodeCommand(frame.payload)),
        ),
    })

  // Queries and the page's errors need the page: only a session has one.
  const answer =
    (document: Document) =>
    (query: BridgeQuery): BridgeReply => {
      const root = Option.liftThrowable(() => document.querySelector(query.selector))()
      return Option.match(Option.flatMap(root, Option.fromNullOr), {
        onNone: () => ({
          id: query.id,
          result: { _tag: "Missing", message: `Nothing on the page matches ${query.selector}` },
        }),
        onSome: (element) => ({
          id: query.id,
          result: {
            _tag: "Outline",
            href: document.location?.href ?? "",
            title: document.title,
            ...outline(element, query.maxNodes),
          },
        }),
      })
    }
  const onQuery = Option.match(active, {
    onNone: () => constVoid,
    onSome:
      ({ tabId, document }) =>
      (raw: unknown) => {
        const query = decodeFrame(raw).pipe(
          Option.filter((frame) => frame.tabId === tabId),
          Option.flatMap((frame) => decodeQuery(frame.payload)),
        )
        if (Option.isSome(query)) send(BRIDGE_EVENTS.reply, () => answer(document)(query.value))
      },
  })
  const uncapture = Option.match(
    Option.flatMap(active, ({ document }) => Option.fromNullOr(document.defaultView)),
    {
      onNone: () => constVoid,
      onSome: (view) => capture(view, globalThis.console, (entry) => send(BRIDGE_EVENTS.console, () => entry)),
    },
  )

  const run = (command: BridgeCommand) =>
    ask((handle) => Effect.andThen(Commands.run(handle, tools)(command), refresh(handle)))
  const onCommand = (raw: unknown) => {
    if (disposed) return
    const command = parse(raw)
    if (Option.isSome(command)) run(command.value)
  }

  hot.on(BRIDGE_EVENTS.command, onCommand)
  hot.on(BRIDGE_EVENTS.query, onQuery)
  hot.on(VITE_SOCKET.closed, onSocketClosed)
  hot.on(VITE_SOCKET.opened, onSocketOpened)

  return {
    sendEvent: (event: RouterEvent) => send(BRIDGE_EVENTS.event, () => encodeEvent(withoutActionFields(event))),
    sendSnapshot,
    sendSilentLoad: (load: SilentLoad) => send(BRIDGE_EVENTS.silentLoad, () => load),
    pushSnapshot,
    dispose: () => {
      send(BRIDGE_EVENTS.disconnect, () => null)
      disposed = true
      uncapture()
      hot.off?.(BRIDGE_EVENTS.command, onCommand)
      hot.off?.(BRIDGE_EVENTS.query, onQuery)
      hot.off?.(VITE_SOCKET.closed, onSocketClosed)
      hot.off?.(VITE_SOCKET.opened, onSocketOpened)
    },
  }
}
