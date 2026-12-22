import {
  selectArrow,
  selectClear,
  selectEmpty,
  selectItemIcons,
  selectItemIndicator,
  selectItemText,
  selectSearch,
  selectSelectAll,
  selectStatus,
} from "@ui-sdk/core/renderer"
import { select, type SelectOptions as SdkSelectOptions } from "@ui-sdk/core/select"
import type { Attributes, Child } from "@adeptus/core/renderer/template"
import type { Page } from "@adeptus/core/web"
import type { PrimitiveParts } from "../handle"
import {
  createParts,
  localPrimitive,
  makePrimitive,
  partEl,
  readPartState,
  type PrimitiveHandle,
  type PrimitiveInit,
} from "../primitive"

/**
 * The handle `Select.make` returns. Parts take it, or a `Select.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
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
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" }, feature: selectArrow },
  clear: { tag: "button", defaultAttrs: { type: "button" }, feature: selectClear },
  empty: { tag: "div", optional: true, feature: selectEmpty },
  input: { tag: "input", feature: selectSearch },
  "item-icon": { tag: "span", feature: selectItemIcons },
  "item-indicator": { tag: "span", optional: true, feature: selectItemIndicator },
  "item-text": { tag: "span", feature: selectItemText },
  list: { tag: "div", feature: selectSearch },
  "select-all": { tag: "div", optional: true, feature: selectSelectAll },
  status: { tag: "div", optional: true, feature: selectStatus },
  "value-icon": { tag: "span", feature: selectItemIcons },
})

const Label: typeof selectParts.Label = (ui, handle, options, ...children) => {
  const attrs = options?.attrs
  return selectParts.Label(
    ui,
    handle,
    {
      ...options,
      attrs: {
        for: `${handle.instance.id}-trigger`,
        ...attrs,
        on: {
          ...attrs?.on,
          click: (event) => {
            const result = attrs?.on?.click?.(event)
            // Keep the SDK's focus-only label press. A browser-forwarded click
            // would also toggle the trigger and open the list.
            if (!event.defaultPrevented) {
              event.preventDefault()
              handle.instance.api.focus()
            }
            return result
          },
        },
      },
    },
    ...children,
  )
}

/**
 * The options of `Select.Value`: the text shown while nothing is selected, and the
 * element's attributes.
 *
 * @since 0.2.0
 * @category Parts
 */
export interface SelectValueOptions<CN = never> {
  /** Shown, with `data-placeholder`, while nothing is selected. */
  readonly placeholder?: string
  readonly attrs?: Attributes<HTMLDivElement, CN>
}

/**
 * Renders the selected labels, or the placeholder, as the value's text. The
 * server draws them and the browser keeps them current. Children replace the text.
 */
function Value<
  CN = never,
  const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>,
>(ui: Page.TemplateUI, handle: PrimitiveParts<typeof select>, options?: SelectValueOptions<CN>, ...children: C) {
  const placeholder = options?.placeholder
  const slotProps =
    placeholder === undefined ? { text: children.length === 0 } : { placeholder, text: children.length === 0 }
  const state = readPartState(handle, "value", slotProps)
  const text = state.placeholder ? (placeholder ?? "") : state.label
  return children.length === 0
    ? partEl(ui, handle, "value", { tag: "div", slotProps, attrs: options?.attrs }, text)
    : partEl(ui, handle, "value", { tag: "div", slotProps, attrs: options?.attrs }, ...children)
}

/**
 * A button that opens a list of options and selects one or several of them.
 *
 * Follows the WAI-ARIA select-only combobox pattern from `@ui-sdk/core`: `Trigger` has
 * `role="combobox"` and `aria-haspopup="listbox"`, and `Content` is a `listbox` of `Item`
 * options. `Value` draws the selected labels, or a placeholder while nothing is selected.
 * `FormInput` is a hidden input that carries a single selection under `name`. With
 * `multiple`, draw one `ValueInput` per selected value.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Select } from "@adeptus/ui/select"
 *
 * const fruits = ["Apple", "Pear", "Plum"]
 *
 * export const Fruit = Page.component({
 *   state: () => ({ fruit: null as string | null, open: false, select: Select.local({ id: "fruit", name: "fruit" }) }),
 * }, (_, __, ui) => {
 *   const { fruit, open, select } = ui.state.value
 *   return select.render({
 *     value: fruit,
 *     open,
 *     onValueChange: value => ui.state.update(s => ({ ...s, fruit: value })),
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *   }, () => Select.Root(ui, select, {},
 *     Select.Label(ui, select, {}, "Fruit"),
 *     Select.Trigger(ui, select, {}, Select.Value(ui, select, { placeholder: "Pick a fruit" })),
 *     Select.Content(ui, select, {},
 *       ...fruits.map(value => Select.Item(ui, select, { slotProps: { value } }, value))),
 *     Select.FormInput(ui, select)))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Select = {
  /**
   * The `@ui-sdk/core` primitive behind the select: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: select,
  /**
   * Creates a select that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<SelectOptions>) => makePrimitive(select, options),
  /**
   * Creates a select owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<SelectOptions>) => localPrimitive(select, options),
  ...selectParts,
  Label,
  // Parts newer than the control. The API reference describes each from its slot.
  /** @since 0.2.0 */
  Arrow: selectParts.Arrow,
  /** @since 0.2.0 */
  Clear: selectParts.Clear,
  /** @since 0.2.0 */
  Empty: selectParts.Empty,
  /** @since 0.2.0 */
  Input: selectParts.Input,
  /** @since 0.2.0 */
  ItemIcon: selectParts.ItemIcon,
  /** @since 0.2.0 */
  ItemIndicator: selectParts.ItemIndicator,
  /** @since 0.2.0 */
  ItemText: selectParts.ItemText,
  /** @since 0.2.0 */
  List: selectParts.List,
  /** @since 0.2.0 */
  SelectAll: selectParts.SelectAll,
  /** @since 0.2.0 */
  Status: selectParts.Status,
  /** @since 0.2.0 */
  ValueIcon: selectParts.ValueIcon,
  /**
   * Draws the `value` part with the selected labels, or the placeholder, as its text.
   *
   * The server draws the text and the browser keeps it current. Children replace the
   * text.
   *
   * @since 0.1.0
   * @category Parts
   */
  Value,
} as const

/**
 * The options of the `select` primitive from `@ui-sdk/core/select`, which
 * `Select.make` and `Select.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type SelectOptions<T = string, Multiple extends boolean | undefined = false> = SdkSelectOptions<T, Multiple>
