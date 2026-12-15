/**
 * The one interpreter of `BridgeCommand`: what a router and the tab's own tools do for
 * each command, whichever surface sent it.
 *
 * @since 0.2.0
 * @category DevTools
 */

import { Effect, Match, Option, Schema } from "effect"
import type { Inspector } from "@adeptus/core"
import type { BridgeCommand } from "./BridgeProtocol"

type RouterHandle = Inspector.RouterHandle
type RegionOverrideMode = Inspector.RegionOverrideMode

/**
 * A command the tab it reached cannot carry out.
 *
 * @since 0.2.0
 * @category Errors
 */
export class UnsupportedCommand extends Schema.TaggedError<UnsupportedCommand>()("UnsupportedCommand", {
  command: Schema.String,
}) {
  override get message() {
    return `This tab cannot run ${this.command}`
  }
}

/**
 * Fails with `UnsupportedCommand` for the command with this tag.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const unsupported = (command: BridgeCommand["_tag"]) => Effect.fail(new UnsupportedCommand({ command }))

type Run = Effect.Effect<void, UnsupportedCommand>

/** What a tab does beside its router: showing the past, the inspection tools on the
 * page, and live edits of what it drew. Every command has one, the same whether the
 * docked panel, a pop-out window or an agent through the dev server sent it.
 *
 * @since 0.2.0
 * @category DevTools
 */
export interface TabTools {
  readonly travel: (seq: number) => Run
  readonly resume: Run
  readonly startPick: Run
  readonly stopPick: Run
  readonly startXray: Run
  readonly stopXray: Run
  readonly setComponentProps: (handleId: string, props: unknown) => Run
  readonly resetComponentProps: (handleId: string) => Run
  readonly setComponentFollow: (handleId: string, name: string, value: unknown) => Run
  readonly remountRef: (handleId: string) => Run
  readonly overrideRegionState: (handleId: string, mode: RegionOverrideMode) => Run
  readonly setTemplateData: (handleId: string, data: unknown) => Run
  readonly resetTemplateData: (handleId: string) => Run
  readonly overrideScreenState: (handleId: string, mode: RegionOverrideMode) => Run
}

/**
 * A tab with none of the tools: each of their commands is refused.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const noTools: TabTools = {
  travel: () => unsupported("Travel"),
  resume: unsupported("Resume"),
  startPick: unsupported("StartPick"),
  stopPick: unsupported("StopPick"),
  startXray: unsupported("StartXray"),
  stopXray: unsupported("StopXray"),
  setComponentProps: () => unsupported("SetComponentProps"),
  resetComponentProps: () => unsupported("ResetComponentProps"),
  setComponentFollow: () => unsupported("SetComponentFollow"),
  remountRef: () => unsupported("RemountRef"),
  overrideRegionState: () => unsupported("OverrideRegionState"),
  setTemplateData: () => unsupported("SetTemplateData"),
  resetTemplateData: () => unsupported("ResetTemplateData"),
  overrideScreenState: () => unsupported("OverrideScreenState"),
}

/** What a router that offers no such operation is asked for it. */
const offered = <A>(operation: Effect.Effect<A> | undefined, command: BridgeCommand["_tag"]): Run =>
  Option.match(Option.fromUndefinedOr(operation), { onNone: () => unsupported(command), onSome: Effect.asVoid })

const chaosOf = (
  handle: RouterHandle,
  command: BridgeCommand["_tag"],
  use: (chaos: Inspector.ChaosController) => Effect.Effect<unknown>,
): Run => offered(Option.getOrUndefined(Option.map(Option.fromUndefinedOr(handle.chaos), use)), command)

/** Carries out a command on a router and the tab's tools: the one interpreter of
 * `BridgeCommand`. `RequestSnapshot` does nothing here: whoever runs a command
 * publishes the snapshot it leaves.
 *
 * Fails with `UnsupportedCommand` when the router or the tools do not offer the
 * operation, such as `Back` on a handle without `back`, or a chaos command on a handle
 * without `chaos`.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const interpret =
  (handle: RouterHandle, tools: TabTools) =>
  (command: BridgeCommand): Run =>
    Match.valueTags(command, {
      Invalidate: ({ keys }) => handle.invalidate(keys),
      Navigate: ({ href }) => handle.navigate(href),
      Back: () => offered(handle.back, "Back"),
      Forward: () => offered(handle.forward, "Forward"),
      Reload: () => handle.reload,
      Travel: ({ seq }) => tools.travel(seq),
      Resume: () => tools.resume,
      SetChaosRule: ({ rule }) => chaosOf(handle, "SetChaosRule", (chaos) => chaos.setRule(rule)),
      RemoveChaosRule: ({ id }) => chaosOf(handle, "RemoveChaosRule", (chaos) => chaos.removeRule(id)),
      ClearChaosRules: () => chaosOf(handle, "ClearChaosRules", (chaos) => chaos.clearRules),
      ReleaseHeld: ({ id }) => chaosOf(handle, "ReleaseHeld", (chaos) => chaos.release(id)),
      ReleaseAllHeld: () => chaosOf(handle, "ReleaseAllHeld", (chaos) => chaos.releaseAll),
      RequestSnapshot: () => Effect.void,
      StartPick: () => tools.startPick,
      StopPick: () => tools.stopPick,
      StartXray: () => tools.startXray,
      StopXray: () => tools.stopXray,
      SetComponentProps: ({ handleId, props }) => tools.setComponentProps(handleId, props),
      ResetComponentProps: ({ handleId }) => tools.resetComponentProps(handleId),
      SetComponentFollow: ({ handleId, name, value }) => tools.setComponentFollow(handleId, name, value),
      RemountRef: ({ handleId }) => tools.remountRef(handleId),
      OverrideRegionState: ({ handleId, mode }) => tools.overrideRegionState(handleId, mode),
      SetTemplateData: ({ handleId, data }) => tools.setTemplateData(handleId, data),
      ResetTemplateData: ({ handleId }) => tools.resetTemplateData(handleId),
      OverrideScreenState: ({ handleId, mode }) => tools.overrideScreenState(handleId, mode),
    })

/**
 * Runs a command, telling the developer when the tab refused it.
 *
 * A refusal is logged as a warning instead of failing.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const run =
  (handle: RouterHandle, tools: TabTools) =>
  (command: BridgeCommand): Effect.Effect<void> =>
    interpret(
      handle,
      tools,
    )(command).pipe(Effect.catchTag("UnsupportedCommand", (refused) => Effect.logWarning(refused.message)))
