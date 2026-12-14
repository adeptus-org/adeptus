import { select, type SelectOptions } from "@ui-sdk/core/select"
import type { Attributes, Child } from "@adeptus/core/renderer/template"
import type { Page } from "@adeptus/core/web"
import { createParts, localPrimitive, makePrimitive, partEl, readPartState, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type SelectHandle = PrimitiveHandle<typeof select>

const selectParts = createParts(select, {
  root: "div",
  label: "label",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  value: "div",
  content: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  item: "div",
  group: "div",
  "group-label": "div",
  separator: "hr",
  "scroll-up-arrow": "div",
  "scroll-down-arrow": "div",
  "form-input": "input",
  "value-input": "input",
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" } },
  clear: { tag: "button", defaultAttrs: { type: "button" } },
  empty: { tag: "div", optional: true },
  input: "input",
  "item-icon": "span",
  "item-indicator": { tag: "span", optional: true },
  "item-text": "span",
  list: "div",
  "select-all": { tag: "div", optional: true },
  status: { tag: "div", optional: true },
  "value-icon": "span",
})

export interface SelectValueOptions<CN = never> {
  readonly placeholder?: string
  readonly attrs?: Attributes<HTMLDivElement, CN>
}

/**
 * Renders the selected labels, or the placeholder, as the value's text. The
 * server draws them and the browser keeps them current. Children replace the text.
 */
function Value<CN = never, const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>>(
  ui: Page.TemplateUI,
  handle: SelectHandle,
  options?: SelectValueOptions<CN>,
  ...children: C
) {
  const placeholder = options?.placeholder
  const slotProps = placeholder === undefined ? { text: children.length === 0 } : { placeholder, text: children.length === 0 }
  const state = readPartState(handle, "value", slotProps)
  const text = state.placeholder ? placeholder ?? "" : state.label
  return children.length === 0
    ? partEl(ui, handle, "value", { tag: "div", slotProps, attrs: options?.attrs }, text)
    : partEl(ui, handle, "value", { tag: "div", slotProps, attrs: options?.attrs }, ...children)
}

export const Select = {
  primitive: select,
  make: (options: PrimitiveInit<SelectOptions>) => makePrimitive(select, options),
  local: (options: PrimitiveInit<SelectOptions>) => localPrimitive(select, options),
  ...selectParts,
  Value,
} as const

export type { SelectOptions }
