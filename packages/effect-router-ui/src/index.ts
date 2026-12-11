export { definePrimitive } from "@ui-sdk/core"
export {
  createParts,
  makePrimitive,
  partEl,
  readPartState,
  resolvePart,
  whenPart,
  type HtmlTag,
  type OptionalPartFn,
  type PartCallOptions,
  type PartsMap,
  type PrimitiveHandle,
  type RequiredPartFn,
  type SlotSpec,
} from "./primitive"

export { Accordion, type AccordionHandle, type AccordionOptions } from "./components/accordion"
export { Dialog, type DialogHandle, type DialogOptions } from "./components/dialog"
export {
  SegmentedControl,
  type SegmentedControlHandle,
  type SegmentedControlOptions,
} from "./components/segmented-control"
export { Slider, type SliderHandle, type SliderOptions, type SliderThumbOptions } from "./components/slider"
export { Switch, type SwitchHandle, type SwitchOptions } from "./components/switch"
export { Tabs, type TabsHandle, type TabsOptions } from "./components/tabs"
export { Tooltip, type TooltipHandle, type TooltipOptions } from "./components/tooltip"
