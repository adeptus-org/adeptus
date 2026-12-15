import {
  comboboxArrow,
  comboboxChips,
  comboboxClear,
  comboboxCreate,
  comboboxEmpty,
  comboboxItemIcons,
  comboboxItemIndicator,
  comboboxItemText,
  comboboxSelectAll,
  comboboxStatus,
  comboboxTrigger,
  comboboxValue,
} from "@ui-sdk/core/renderer"
import { combobox, type ComboboxOptions as SdkComboboxOptions } from "@ui-sdk/core/combobox"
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
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" }, feature: comboboxArrow },
  chips: { tag: "div", feature: comboboxChips },
  chip: { tag: "div", feature: comboboxChips },
  "chip-remove": { tag: "button", defaultAttrs: { type: "button" }, feature: comboboxChips },
  "chips-overflow": { tag: "span", optional: true, feature: comboboxChips },
  clear: { tag: "button", defaultAttrs: { type: "button" }, feature: comboboxClear },
  create: { tag: "div", optional: true, feature: comboboxCreate },
  empty: { tag: "div", optional: true, feature: comboboxEmpty },
  "item-icon": { tag: "span", feature: comboboxItemIcons },
  "item-indicator": { tag: "span", optional: true, feature: comboboxItemIndicator },
  "item-text": { tag: "span", feature: comboboxItemText },
  "select-all": { tag: "div", optional: true, feature: comboboxSelectAll },
  status: { tag: "div", optional: true, feature: comboboxStatus },
  trigger: { tag: "button", defaultAttrs: { type: "button" }, feature: comboboxTrigger },
  value: { tag: "span", feature: comboboxValue },
  "value-icon": { tag: "span", feature: comboboxItemIcons },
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
  // Parts newer than the control. The API reference describes each from its slot.
  /** @since 0.2.0 */
  Arrow: comboboxParts.Arrow,
  /** @since 0.2.0 */
  Chip: comboboxParts.Chip,
  /** @since 0.2.0 */
  ChipRemove: comboboxParts.ChipRemove,
  /** @since 0.2.0 */
  Chips: comboboxParts.Chips,
  /** @since 0.2.0 */
  ChipsOverflow: comboboxParts.ChipsOverflow,
  /** @since 0.2.0 */
  Clear: comboboxParts.Clear,
  /** @since 0.2.0 */
  Create: comboboxParts.Create,
  /** @since 0.2.0 */
  Empty: comboboxParts.Empty,
  /** @since 0.2.0 */
  ItemIcon: comboboxParts.ItemIcon,
  /** @since 0.2.0 */
  ItemIndicator: comboboxParts.ItemIndicator,
  /** @since 0.2.0 */
  ItemText: comboboxParts.ItemText,
  /** @since 0.2.0 */
  SelectAll: comboboxParts.SelectAll,
  /** @since 0.2.0 */
  Status: comboboxParts.Status,
  /** @since 0.2.0 */
  Trigger: comboboxParts.Trigger,
  /** @since 0.2.0 */
  Value: comboboxParts.Value,
  /** @since 0.2.0 */
  ValueIcon: comboboxParts.ValueIcon,
} as const

/**
 * The options of the `combobox` primitive from `@ui-sdk/core/combobox`, which
 * `Combobox.make` and `Combobox.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ComboboxOptions<T = string, Multiple extends boolean | undefined = false> = SdkComboboxOptions<T, Multiple>
