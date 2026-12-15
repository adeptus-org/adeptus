import { listbox, type ListboxOptions as SdkListboxOptions } from "@ui-sdk/core/listbox"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Listbox.make` returns. Parts take it, or a `Listbox.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ListboxHandle = PrimitiveHandle<typeof listbox>

const listboxParts = createParts(listbox, {
  root: "div",
  item: "div",
  "item-indicator": "div",
  "item-icon": "span",
  group: "div",
  "group-label": "div",
  separator: "hr",
  "form-input": "input",
  "value-input": "input",
})

/**
 * A list of options that selects one or several of them.
 *
 * Follows the WAI-ARIA listbox pattern from `@ui-sdk/core`: `Root` has `role="listbox"` and
 * each `Item` is an `option`, in `Group`s with a `GroupLabel` if needed. `FormInput` is a
 * hidden input that carries a single selection under `name`. With `multiple`, draw one
 * `ValueInput` per selected value.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Listbox } from "@adeptus/ui/listbox"
 *
 * const sizes = ["Small", "Medium", "Large"]
 *
 * export const Size = Page.component({
 *   state: () => ({ size: "Medium", list: Listbox.local({ id: "size", name: "size" }) }),
 * }, (_, __, ui) => {
 *   const { size, list } = ui.state.value
 *   return list.render({
 *     value: size,
 *     onValueChange: value => ui.state.update(s => ({ ...s, size: value ?? s.size })),
 *   }, () => ui.el("div", {},
 *     Listbox.Root(ui, list, { attrs: { "aria-label": "Size" } },
 *       ...sizes.map(value => Listbox.Item(ui, list, { slotProps: { value } }, value))),
 *     Listbox.FormInput(ui, list)))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Listbox = {
  /**
   * The `@ui-sdk/core` primitive behind the listbox: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: listbox,
  /**
   * Creates a listbox that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ListboxOptions>) => makePrimitive(listbox, options),
  /**
   * Creates a listbox owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ListboxOptions>) => localPrimitive(listbox, options),
  ...listboxParts,
} as const

/**
 * The options of the `listbox` primitive from `@ui-sdk/core/listbox`, which
 * `Listbox.make` and `Listbox.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ListboxOptions<T = string, Multiple extends boolean | undefined = false> = SdkListboxOptions<T, Multiple>
