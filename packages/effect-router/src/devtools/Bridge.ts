import { Effect, Match, Option, Schema } from "effect"
import type { RouterEvent } from "../core/journal/Event"
import { RouterEvent as RouterEventSchema } from "../core/journal/Event"
import type { RouterHandle } from "../core/inspector/Inspector"
import { RouterInspectionSnapshot } from "../core/inspector/Inspector"
import { BRIDGE_EVENTS, BridgeCommand } from "../core/inspector/BridgeProtocol"
import { getComponentById, getRefById, getRegionById, getScreenById, getTemplateById } from "../renderer/template/Inspect"

/** Minimal shape of Vite's `import.meta.hot` needed by the devtools bridge. */
export interface ViteHotLike {
  readonly send: (event: string, data?: unknown) => void
  readonly on: (event: string, cb: (data: unknown) => void) => void
  readonly off?: (event: string, cb: (data: unknown) => void) => void
}

const encodeEvent = Schema.encodeSync(Schema.toCodecJson(RouterEventSchema))
const encodeSnapshot = Schema.encodeSync(Schema.toCodecJson(RouterInspectionSnapshot))
const decodeCommand = Schema.decodeUnknownOption(Schema.toCodecJson(BridgeCommand))

/**
 * Connects a browser devtools session to Vite's HMR WebSocket (`import.meta.hot`),
 * forwarding journal events and live router snapshots to the dev server and executing
 * remote commands from CLIs or AI agents against `RouterHandle`.
 */
export const attach = (
  hot: ViteHotLike,
  ask: (use: (handle: RouterHandle) => Effect.Effect<void>) => void,
  timeTravel?: { readonly travel: (seq: number) => void; readonly resume: () => void },
) => {
  const pushSnapshot = () =>
    ask((handle) =>
      handle.inspect === undefined
        ? Effect.void
        : Effect.map(handle.inspect, (snapshot) => {
          hot.send(BRIDGE_EVENTS.snapshot, encodeSnapshot(snapshot))
        }))

  const onCommand = (raw: unknown) => {
    const parsed = decodeCommand(raw)
    if (parsed._tag === "None") return
    const command = parsed.value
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
        SetComponentProps: ({ handleId, props }) =>
          Effect.sync(() => {
            Option.match(getComponentById(handleId), {
              onNone: () => {},
              onSome: (cmp) => { cmp.setProps(props); cmp.redraw() },
            })
          }),
        ResetComponentProps: ({ handleId }) =>
          Effect.sync(() => {
            Option.match(getComponentById(handleId), {
              onNone: () => {},
              onSome: (cmp) => { cmp.resetProps(); cmp.redraw() },
            })
          }),
        SetComponentFollow: ({ handleId, name, value }) =>
          Option.match(getComponentById(handleId), {
            onNone: () => Effect.void,
            onSome: (cmp) => cmp.setFollow(name, value),
          }),
        RemountRef: ({ handleId }) =>
          Effect.sync(() => {
            Option.match(getRefById(handleId), {
              onNone: () => {},
              onSome: (r) => r.remount(),
            })
          }),
        OverrideRegionState: ({ handleId, mode }) =>
          Effect.sync(() => {
            Option.match(getRegionById(handleId), {
              onNone: () => {},
              onSome: (reg) => reg.setOverride(mode),
            })
          }),
        SetTemplateData: ({ handleId, data }) =>
          Effect.sync(() => {
            Option.match(getTemplateById(handleId), {
              onNone: () => {},
              onSome: (tpl) => { tpl.setData(data); tpl.redraw() },
            })
          }),
        ResetTemplateData: ({ handleId }) =>
          Effect.sync(() => {
            Option.match(getTemplateById(handleId), {
              onNone: () => {},
              onSome: (tpl) => { tpl.resetData(); tpl.redraw() },
            })
          }),
        OverrideScreenState: ({ handleId, mode }) =>
          Effect.sync(() => {
            Option.match(getScreenById(handleId), {
              onNone: () => {},
              onSome: (scr) => scr.setOverride(mode),
            })
          }),
        RequestSnapshot: () =>
          handle.inspect === undefined
            ? Effect.void
            : Effect.map(handle.inspect, (snapshot) => {
              hot.send(BRIDGE_EVENTS.snapshot, encodeSnapshot(snapshot))
            }),
      }).pipe(Effect.tap(() =>
        command._tag === "RequestSnapshot"
          ? Effect.void
          : handle.inspect === undefined
          ? Effect.void
          : Effect.map(handle.inspect, (snapshot) => {
            hot.send(BRIDGE_EVENTS.snapshot, encodeSnapshot(snapshot))
          }))))
  }

  hot.on(BRIDGE_EVENTS.command, onCommand)

  return {
    sendEvent: (event: RouterEvent) => {
      try {
        hot.send(BRIDGE_EVENTS.event, encodeEvent(event))
      } catch {
        // Ignore transient WS disconnects during HMR reloads.
      }
    },
    pushSnapshot,
    dispose: () => {
      hot.off?.(BRIDGE_EVENTS.command, onCommand)
    },
  }
}
