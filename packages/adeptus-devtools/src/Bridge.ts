import { Boolean as Bool, Effect, Match, Option, Schema } from "effect"
import { constVoid } from "effect/Function"
import { Inspector, Journal } from "@adeptus/core"
import type { Inspect } from "@adeptus/core/renderer/template"
import { BRIDGE_EVENTS, BridgeCommand, BridgeFrame, BridgeQuery, type BridgeReply } from "./BridgeProtocol"
import { capture } from "./ConsoleCapture"
import { outline } from "./DomOutline"
import { withoutActionFields } from "./Metadata"

type RouterEvent = Journal.RouterEvent
type RouterHandle = Inspector.RouterHandle
type Inspection = Inspect.Inspection
type RouterInspectionSnapshot = Inspector.RouterInspectionSnapshot
const { RouterInspectionSnapshot } = Inspector
const RouterEventSchema = Journal.RouterEvent

/** Minimal shape of Vite's `import.meta.hot` needed by the devtools bridge. */
export interface ViteHotLike {
  readonly send: (event: string, data?: unknown) => void
  readonly on: (event: string, cb: (data: unknown) => void) => void
  readonly off?: (event: string, cb: (data: unknown) => void) => void
}

const encodeEvent = Schema.encodeSync(Schema.toCodecJson(RouterEventSchema))
const encodeSnapshot = Schema.encodeSync(Schema.toCodecJson(RouterInspectionSnapshot))
const decodeFrame = Schema.decodeUnknownOption(BridgeFrame)
const decodeCommand = Schema.decodeUnknownOption(Schema.toCodecJson(BridgeCommand))
const decodeQuery = Schema.decodeUnknownOption(BridgeQuery)

/**
 * Connects a browser devtools session to Vite's HMR WebSocket (`import.meta.hot`),
 * forwarding journal events and live router snapshots to the dev server and executing
 * remote commands from CLIs or AI agents against `RouterHandle`.
 */
export const attach = (
  hot: ViteHotLike,
  ask: (use: (handle: RouterHandle) => Effect.Effect<void>) => void,
  timeTravel?: { readonly travel: (seq: number) => void; readonly resume: () => void },
  inspection?: Inspection,
  session?: {
    readonly tabId: string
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
    hot.send(name, Option.match(active, {
      onNone: () => payload,
      onSome: ({ tabId }) => ({ tabId, payload }),
    }))
  })
  const send = (name: string, encode: () => unknown) => {
    Bool.match(disposed, { onTrue: constVoid, onFalse: () => post(name, encode) })
  }
  const sendSnapshot = (snapshot: RouterInspectionSnapshot) => send(BRIDGE_EVENTS.snapshot, () => encodeSnapshot(snapshot))
  const refresh = session?.refresh ?? ((handle: RouterHandle) => Option.match(Option.fromUndefinedOr(handle.inspect), {
    onNone: () => Effect.void, onSome: (inspect) => Effect.map(inspect, sendSnapshot),
  }))
  const pushSnapshot = () => ask(refresh)
  const parse = (raw: unknown) => Option.match(active, {
    onNone: () => decodeCommand(raw),
    onSome: ({ tabId }) => decodeFrame(raw).pipe(
      Option.filter((frame) => frame.tabId === tabId),
      Option.flatMap((frame) => decodeCommand(frame.payload)),
    ),
  })

  // Queries and the page's errors need the page: only a session has one.
  const answer = (document: Document) => (query: BridgeQuery): BridgeReply => {
    const root = Option.liftThrowable(() => document.querySelector(query.selector))()
    return Option.match(Option.flatMap(root, Option.fromNullOr), {
      onNone: () => ({ id: query.id, result: { _tag: "Missing", message: `Nothing on the page matches ${query.selector}` } }),
      onSome: (element) => ({
        id: query.id,
        result: { _tag: "Outline", href: document.location?.href ?? "", title: document.title, ...outline(element, query.maxNodes) },
      }),
    })
  }
  const onQuery = Option.match(active, {
    onNone: () => constVoid,
    onSome: ({ tabId, document }) => (raw: unknown) => {
      const query = decodeFrame(raw).pipe(
        Option.filter((frame) => frame.tabId === tabId),
        Option.flatMap((frame) => decodeQuery(frame.payload)),
      )
      for (const asked of Option.toArray(query)) send(BRIDGE_EVENTS.reply, () => answer(document)(asked))
    },
  })
  const uncapture = Option.match(Option.flatMap(active, ({ document }) => Option.fromNullOr(document.defaultView)), {
    onNone: () => constVoid,
    onSome: (view) => capture(view, globalThis.console, (entry) => send(BRIDGE_EVENTS.console, () => entry)),
  })

  const run = (command: BridgeCommand) =>
    ask((handle) =>
      Match.valueTags(command, {
        Invalidate: ({ keys }) => handle.invalidate(keys),
        Navigate: ({ href }) => handle.navigate(href),
        Back: () => handle.back ?? Effect.void,
        Forward: () => handle.forward ?? Effect.void,
        Reload: () => handle.reload,
        Travel: ({ seq }) => Effect.sync(() => timeTravel?.travel(seq)),
        Resume: () => Effect.sync(() => timeTravel?.resume()),
        SetChaosRule: ({ rule }) => handle.chaos?.setRule(rule) ?? Effect.void,
        RemoveChaosRule: ({ id }) => handle.chaos?.removeRule(id) ?? Effect.void,
        ClearChaosRules: () => handle.chaos?.clearRules ?? Effect.void,
        ReleaseHeld: ({ id }) => Effect.asVoid(handle.chaos?.release(id) ?? Effect.void),
        ReleaseAllHeld: () => Effect.asVoid(handle.chaos?.releaseAll ?? Effect.void),
        StartPick: () => Effect.void,
        StopPick: () => Effect.void,
        StartXray: () => Effect.void,
        StopXray: () => Effect.void,
        SetComponentProps: ({ handleId, props }) =>
          Effect.sync(() => {
            Option.match(inspection?.getComponentById(handleId) ?? Option.none(), {
              onNone: () => {},
              onSome: (cmp) => { cmp.setProps(props); cmp.redraw() },
            })
          }),
        ResetComponentProps: ({ handleId }) =>
          Effect.sync(() => {
            Option.match(inspection?.getComponentById(handleId) ?? Option.none(), {
              onNone: () => {},
              onSome: (cmp) => { cmp.resetProps(); cmp.redraw() },
            })
          }),
        SetComponentFollow: ({ handleId, name, value }) =>
          Option.match(inspection?.getComponentById(handleId) ?? Option.none(), {
            onNone: () => Effect.void,
            onSome: (cmp) => cmp.setFollow(name, value),
          }),
        RemountRef: ({ handleId }) =>
          Effect.sync(() => {
            Option.match(inspection?.getRefById(handleId) ?? Option.none(), {
              onNone: () => {},
              onSome: (r) => r.remount(),
            })
          }),
        OverrideRegionState: ({ handleId, mode }) =>
          Effect.sync(() => {
            Option.match(inspection?.getRegionById(handleId) ?? Option.none(), {
              onNone: () => {},
              onSome: (reg) => reg.setOverride(mode),
            })
          }),
        SetTemplateData: ({ handleId, data }) =>
          Effect.sync(() => {
            Option.match(inspection?.getTemplateById(handleId) ?? Option.none(), {
              onNone: () => {},
              onSome: (tpl) => { tpl.setData(data); tpl.redraw() },
            })
          }),
        ResetTemplateData: ({ handleId }) =>
          Effect.sync(() => {
            Option.match(inspection?.getTemplateById(handleId) ?? Option.none(), {
              onNone: () => {},
              onSome: (tpl) => { tpl.resetData(); tpl.redraw() },
            })
          }),
        OverrideScreenState: ({ handleId, mode }) =>
          Effect.sync(() => {
            Option.match(inspection?.getScreenById(handleId) ?? Option.none(), {
              onNone: () => {},
              onSome: (scr) => scr.setOverride(mode),
            })
          }),
        RequestSnapshot: () => Effect.void,
      }).pipe(Effect.andThen(refresh(handle))))
  const onCommand = (raw: unknown) => Bool.match(disposed, {
    onTrue: constVoid,
    onFalse: () => Option.match(parse(raw), { onNone: constVoid, onSome: run }),
  })

  hot.on(BRIDGE_EVENTS.command, onCommand)
  hot.on(BRIDGE_EVENTS.query, onQuery)

  return {
    sendEvent: (event: RouterEvent) => send(BRIDGE_EVENTS.event, () => encodeEvent(withoutActionFields(event))),
    sendSnapshot,
    pushSnapshot,
    dispose: () => {
      send(BRIDGE_EVENTS.disconnect, () => null)
      disposed = true
      uncapture()
      hot.off?.(BRIDGE_EVENTS.command, onCommand)
      hot.off?.(BRIDGE_EVENTS.query, onQuery)
    },
  }
}
