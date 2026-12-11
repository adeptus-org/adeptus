import { button, type ButtonOptions } from "@ui-sdk/core/button"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type ButtonHandle = PrimitiveHandle<typeof button>

const buttonParts = createParts(button, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
})

export const Button = {
  primitive: button,
  make: (options?: ButtonOptions) => makePrimitive(button, options as never),
  ...buttonParts,
} as const

export type { ButtonOptions }
