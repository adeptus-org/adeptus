import { switchPrimitive, type SwitchOptions } from "@ui-sdk/core/switch"
import { localPrimitive } from "../handle"
import { createParts, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type SwitchHandle = PrimitiveHandle<typeof switchPrimitive>

const parts = createParts(switchPrimitive, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
  thumb: "span",
  input: "input",
})

export const Switch = {
  primitive: switchPrimitive,
  make: (options: PrimitiveInit<SwitchOptions>) => makePrimitive(switchPrimitive, options),
  /** Allocate once in Page.component state and render with checked + onCheckedChange. */
  local: (options: SwitchOptions & { readonly id: string; readonly checked: boolean }) =>
    localPrimitive(switchPrimitive, options),
  ...parts,
} as const

export type { SwitchOptions }
