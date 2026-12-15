import { autocomplete, type AutocompleteOptions as SdkAutocompleteOptions } from "@ui-sdk/core/autocomplete"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Autocomplete.make` returns. Parts take it, or a `Autocomplete.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type AutocompleteHandle = PrimitiveHandle<typeof autocomplete>

const autocompleteParts = createParts(autocomplete, {
  label: "label",
  input: "input",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  clear: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  header: "div",
  list: "div",
  item: "div",
  "item-text": "div",
  "item-icon": "span",
  group: "div",
  "group-label": "div",
  separator: "hr",
  empty: "div",
  status: "div",
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" } },
})

/**
 * A text input that suggests completions from a list while it keeps any text typed.
 *
 * Follows the WAI-ARIA combobox pattern with list autocompletion from `@ui-sdk/core`: `Input`
 * has `role="combobox"` and `aria-autocomplete="list"`, and `List` is a `listbox` of `Item`
 * options. Its value is the text, which a chosen suggestion fills in. `Content` and `Viewport`
 * are drawn only while the suggestions are open. It has no hidden input: the text lives in
 * `Input`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Autocomplete } from "@adeptus/ui/autocomplete"
 *
 * const cities = ["Lisbon", "Madrid", "Paris"]
 *
 * export const City = Page.component({
 *   state: () => ({ text: "", open: false, city: Autocomplete.local({ id: "city" }) }),
 * }, (_, __, ui) => {
 *   const { text, open, city } = ui.state.value
 *   return city.render({
 *     value: text,
 *     open,
 *     onValueChange: value => ui.state.update(s => ({ ...s, text: value })),
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *   }, () => ui.el("div", {},
 *     Autocomplete.Label(ui, city, {}, "City"),
 *     Autocomplete.Input(ui, city),
 *     Autocomplete.Content(ui, city, {},
 *       Autocomplete.List(ui, city, {},
 *         ...cities.map(name => Autocomplete.Item(ui, city, { slotProps: { value: name } }, name))))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Autocomplete = {
  /**
   * The `@ui-sdk/core` primitive behind the autocomplete: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: autocomplete,
  /**
   * Creates an autocomplete that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<AutocompleteOptions>) => makePrimitive(autocomplete, options),
  /**
   * Creates an autocomplete owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<AutocompleteOptions>) => localPrimitive(autocomplete, options),
  ...autocompleteParts,
} as const

/**
 * The options of the `autocomplete` primitive from `@ui-sdk/core/autocomplete`, which
 * `Autocomplete.make` and `Autocomplete.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type AutocompleteOptions = SdkAutocompleteOptions
