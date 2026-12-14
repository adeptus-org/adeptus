import { command, type CommandOptions } from "@ui-sdk/core/command"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type CommandHandle = PrimitiveHandle<typeof command>

const commandParts = createParts(command, {
  root: "div",
  input: "input",
  list: "div",
  item: "div",
  "item-text": "div",
  "item-icon": "span",
  group: "div",
  "group-label": "div",
  separator: "hr",
  empty: "div",
  status: "div",
  page: "div",
  shortcut: "span",
})

export const Command = {
  primitive: command,
  make: (options: PrimitiveInit<CommandOptions>) => makePrimitive(command, options),
  local: (options: PrimitiveInit<CommandOptions>) => localPrimitive(command, options),
  ...commandParts,
} as const

export type { CommandOptions }
