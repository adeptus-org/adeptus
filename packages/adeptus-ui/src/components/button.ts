import { button, type ButtonOptions } from "@ui-sdk/core/button"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ButtonHandle = PrimitiveHandle<typeof button>

const buttonParts = createParts(button, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
})

export const Button = {
  primitive: button,
  make: (options: PrimitiveInit<ButtonOptions>) => makePrimitive(button, options),
  local: (options: PrimitiveInit<ButtonOptions>) => localPrimitive(button, options),
  ...buttonParts,
} as const

export type { ButtonOptions }
