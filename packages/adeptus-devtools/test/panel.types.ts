import type { Commands, Controls, Panel } from "../src"

type Same<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false

// What a panel, its controls and a tab's tools offer is always there: a member a
// host forgot to wire does not compile, rather than doing nothing at run time.
export const panel: Same<Panel.Panel, Required<Panel.Panel>> = true
export const controls: Same<Controls.DevtoolsControls, Required<Controls.DevtoolsControls>> = true
export const tools: Same<Commands.TabTools, Required<Commands.TabTools>> = true
