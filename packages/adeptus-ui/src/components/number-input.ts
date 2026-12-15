import { numberInput, type NumberInputOptions as SdkNumberInputOptions } from "@ui-sdk/core/number-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `NumberInput.make` returns. Parts take it, or a `NumberInput.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type NumberInputHandle = PrimitiveHandle<typeof numberInput>

const numberInputParts = createParts(numberInput, {
  root: "div",
  group: "div",
  control: "input",
  increment: { tag: "button", defaultAttrs: { type: "button" } },
  decrement: { tag: "button", defaultAttrs: { type: "button" } },
  "scrub-area": "div",
  "scrub-area-cursor": "div",
  "hidden-input": "input",
})

/**
 * A numeric field with increment and decrement buttons, typed values in the locale and
 * scrubbing.
 *
 * `Control` is a text input that reads the number typed, `Increment` and `Decrement` step the
 * value, and `ScrubArea` changes it by dragging. `HiddenInput` is a hidden input that submits
 * the number under `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { NumberInput } from "@adeptus/ui/number-input"
 *
 * export const Quantity = Page.component({
 *   state: () => ({ quantity: 1 as number | null, input: NumberInput.local({ id: "quantity", name: "quantity", min: 1 }) }),
 * }, (_, __, ui) => {
 *   const { quantity, input } = ui.state.value
 *   return input.render({
 *     value: quantity,
 *     onValueChange: value => ui.state.update(s => ({ ...s, quantity: value })),
 *   }, () => NumberInput.Root(ui, input, {},
 *     NumberInput.Group(ui, input, {},
 *       NumberInput.Decrement(ui, input, {}, "−"),
 *       NumberInput.Control(ui, input, { attrs: { "aria-label": "Quantity" } }),
 *       NumberInput.Increment(ui, input, {}, "+")),
 *     NumberInput.HiddenInput(ui, input)))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const NumberInput = {
  /**
   * The `@ui-sdk/core` primitive behind the number input: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: numberInput,
  /**
   * Creates a number input that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<NumberInputOptions>) => makePrimitive(numberInput, options),
  /**
   * Creates a number input owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<NumberInputOptions>) => localPrimitive(numberInput, options),
  ...numberInputParts,
} as const

/**
 * The options of the `numberInput` primitive from `@ui-sdk/core/number-input`, which
 * `NumberInput.make` and `NumberInput.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type NumberInputOptions = SdkNumberInputOptions
