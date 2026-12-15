import { combobox, type ComboboxOptions } from "@ui-sdk/core/combobox"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Combobox.make` returns. Parts take it, or a `Combobox.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ComboboxHandle = PrimitiveHandle<typeof combobox>

const comboboxParts = createParts(combobox, {
  root: "div",
  label: "label",
  input: "input",
  content: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  header: "div",
  list: "div",
  item: "div",
  group: "div",
  "group-label": "div",
  separator: "hr",
  "form-input": "input",
  "value-input": "input",
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" } },
  chips: "div",
  chip: "div",
  "chip-remove": { tag: "button", defaultAttrs: { type: "button" } },
  "chips-overflow": { tag: "span", optional: true },
  clear: { tag: "button", defaultAttrs: { type: "button" } },
  create: { tag: "div", optional: true },
  empty: { tag: "div", optional: true },
  "item-icon": "span",
  "item-indicator": { tag: "span", optional: true },
  "item-text": "span",
  "select-all": { tag: "div", optional: true },
  status: { tag: "div", optional: true },
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  value: "span",
  "value-icon": "span",
})

/**
 * An input that filters a list of options and selects one or several of them.
 *
 * Follows the WAI-ARIA combobox pattern from `@ui-sdk/core`: `Input` has `role="combobox"`,
 * and `Content` holds `List`, a `listbox` of `Item` options. With `multiple`, `Chips` show the
 * selected values, and `Create` offers an option made from the typed text. `FormInput` is a
 * hidden input that carries a single selection under `name`. With `multiple`, draw one
 * `ValueInput` per selected value.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Combobox } from "@adeptus/ui/combobox"
 *
 * const languages = ["TypeScript", "Rust", "Go"]
 *
 * export const Language = Page.component({
 *   state: () => ({ value: "", open: false, language: Combobox.local({ id: "language", name: "language" }) }),
 * }, (_, __, ui) => {
 *   const { value, open, language } = ui.state.value
 *   return language.render({
 *     value,
 *     open,
 *     onValueChange: next => ui.state.update(s => ({ ...s, value: next ?? "" })),
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *   }, () => Combobox.Root(ui, language, {},
 *     Combobox.Label(ui, language, {}, "Language"),
 *     Combobox.Input(ui, language),
 *     Combobox.Content(ui, language, {},
 *       Combobox.List(ui, language, {},
 *         ...languages.map(name => Combobox.Item(ui, language, { slotProps: { value: name } }, name)))),
 *     Combobox.FormInput(ui, language)))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Combobox = {
  /**
   * The `@ui-sdk/core` primitive behind the combobox: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: combobox,
  /**
   * Creates a combobox that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ComboboxOptions>) => makePrimitive(combobox, options),
  /**
   * Creates a combobox owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ComboboxOptions>) => localPrimitive(combobox, options),
  ...comboboxParts,
} as const

export type { ComboboxOptions }
