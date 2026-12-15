/**
 * What a panel asks of the tab it inspects, and the controls of a panel that drives
 * nothing.
 *
 * @since 0.2.0
 * @category DevTools
 */

import { Option } from "effect"
import { constVoid } from "effect/Function"
import type { Inspector } from "@adeptus/core"
import type { BridgeCommand } from "./BridgeProtocol"
import type * as ChannelProtocol from "./ChannelProtocol"

/**
 * What a panel asks of the tab it inspects. Everything that changes the tab is a
 * `BridgeCommand`, which the docked panel, a pop-out window and an agent through the
 * dev server all send to the same interpreter. The rest are reads and the panel's
 * own window.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface DevtoolsControls {
  /** The headless run a read-only panel shows: it drives nothing. */
  readonly runId: string | undefined
  readonly command: (command: BridgeCommand) => void
  /** Asks which keys invalidating this one would expire; the answer arrives as `Panel.impacted`. */
  readonly simulateInvalidate: (key: string) => void
  readonly diffAt: (fromSeq: number, toSeq: number) => ReadonlyArray<Inspector.StateDiffEntry>
  readonly vitestTest: (use: (code: string) => void) => void
  /** Asks for the mounted instances; they arrive as `Panel.setInstances`. */
  readonly requestInstances: () => void
  readonly revealInstance: (handleId: string) => void
  readonly highlightAncestor: (request: ChannelProtocol.HighlightRequest) => void
  /** Opens a pop-out window, where the panel can have one. */
  readonly popout: Option.Option<() => void>
  readonly dockBack: () => void
  readonly selectTab: (tabId: string) => void
  readonly setFollowFocused: (follow: boolean) => void
}

/**
 * True when the panel can drive a tab, rather than show a finished run.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const drives = (controls: DevtoolsControls) => controls.runId === undefined

/**
 * A panel with nothing behind it: each control does nothing and reads are empty.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const inert: DevtoolsControls = {
  runId: undefined,
  command: constVoid,
  simulateInvalidate: constVoid,
  diffAt: () => [],
  vitestTest: constVoid,
  requestInstances: constVoid,
  revealInstance: constVoid,
  highlightAncestor: constVoid,
  popout: Option.none(),
  dockBack: constVoid,
  selectTab: constVoid,
  setFollowFocused: constVoid,
}
