import { toastProgress } from "@ui-sdk/core/renderer"
import { toastRegion } from "@ui-sdk/core/toast"
import { createParts, type SlotSpec } from "../src/primitive"

// A slot an SDK feature adds names that feature in its spec.
const progress: SlotSpec = { tag: "div", optional: true, feature: toastProgress }
export const featureContract = () =>
  createParts(toastRegion, {
    region: "div",
    list: "div",
    root: "div",
    title: "h3",
    description: "p",
    action: "button",
    close: "button",
    progress,
  })
// @ts-expect-error A feature is the SDK's feature object, not its name.
export const namedFeature: SlotSpec = { tag: "div", feature: "toastProgress" }
