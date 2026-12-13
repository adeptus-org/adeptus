import { switchPrimitive, type SwitchOptions } from "@ui-sdk/core/switch"
import { createParts, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type SwitchHandle = PrimitiveHandle<typeof switchPrimitive>

const parts = createParts(switchPrimitive, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
  thumb: "span",
})

export const Switch = {
  primitive: switchPrimitive,
  make: (options?: PrimitiveInit<SwitchOptions>) => makePrimitive(switchPrimitive, options),
  ...parts,
} as const

export type { SwitchOptions }
