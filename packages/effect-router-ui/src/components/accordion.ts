import { accordion, type AccordionOptions } from "@ui-sdk/core/accordion"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type AccordionHandle = PrimitiveHandle<typeof accordion>

const parts = createParts(accordion, {
  root: "div",
  item: "div",
  header: "h3",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  panel: { tag: "div", optional: true },
})

export const Accordion = {
  primitive: accordion,
  make: (options?: AccordionOptions) => makePrimitive(accordion, options),
  ...parts,
} as const

export type { AccordionOptions }
