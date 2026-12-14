import { accordion, type AccordionOptions } from "@ui-sdk/core/accordion"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type AccordionHandle = PrimitiveHandle<typeof accordion>

const parts = createParts(accordion, {
  root: "div",
  item: "div",
  header: heading("h3"),
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  panel: { tag: "div", optional: true },
})

export const Accordion = {
  primitive: accordion,
  make: (options: PrimitiveInit<AccordionOptions>) => makePrimitive(accordion, options),
  local: (options: PrimitiveInit<AccordionOptions>) => localPrimitive(accordion, options),
  ...parts,
} as const

export type { AccordionOptions }
