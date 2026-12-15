import type { Layer } from "effect"
import type * as Commands from "../src/Commands"
import type * as Controls from "../src/Controls"
import type { DevtoolsStore, DevtoolsStoreShape } from "../src/Store"
import type { Lab, LabShape } from "../src/Lab"
import type { Overhead } from "../src/Overhead"
import type * as Panel from "../src/Panel"
import type { Selection, SelectionShape } from "../src/Selection"
import type { Timeline, TimelineShape } from "../src/Timeline"
import type { TimelineIndex } from "../src/TimelineIndex"

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

// What a panel, its controls and a tab's tools offer is always there: a member a
// host forgot to wire does not compile, rather than doing nothing at run time.
export const panel: Same<Panel.Panel, Required<Panel.Panel>> = true
export const controls: Same<Controls.DevtoolsControls, Required<Controls.DevtoolsControls>> = true
export const tools: Same<Commands.TabTools, Required<Commands.TabTools>> = true

// The panel's state is split into services, each built by its own layer from the
// services it names. The shell holds nothing of the recording, the picked element
// or the lab.
type Needs<L> = L extends Layer.Layer<infer _A, infer _E, infer R> ? R : never
export const timelineNeeds: Same<Needs<ReturnType<typeof Timeline.layer>>, DevtoolsStore> = true
export const selectionNeeds: Same<Needs<typeof Selection.layer>, DevtoolsStore | Timeline> = true
export const labNeeds: Same<Needs<typeof Lab.layer>, DevtoolsStore> = true
export const overheadNeeds: Same<Needs<typeof Overhead.layer>, Timeline> = true
export const indexNeeds: Same<Needs<typeof TimelineIndex.layer>, Timeline> = true
export const panelServices: Same<
  Panel.PanelServices,
  DevtoolsStore | Timeline | TimelineIndex | Selection | Lab | Overhead
> = true
export const shellOnly: Same<
  Extract<keyof DevtoolsStoreShape, keyof TimelineShape | keyof SelectionShape | keyof LabShape>,
  never
> = true
