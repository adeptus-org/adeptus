import { Context } from "effect"
import type { ScreenData } from "./OutletPlan"
import type { OutletMetrics } from "./OutletRecording"

/** A view of a simulated screen never changes router state or browser history. */
export interface ScreenInspection {
  readonly attach: <E>(
    root: HTMLElement,
    current: () => ScreenData<E>,
    preview: (screen: ScreenData<E>) => void,
  ) => OutletMetrics & { readonly reset: () => void; readonly dispose: () => void }
}

export const ScreenInspection = Context.Reference<ScreenInspection | undefined>("effect-router/dom/ScreenInspection", {
  defaultValue: () => undefined,
})
