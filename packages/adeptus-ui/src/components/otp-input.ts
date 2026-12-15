import { otpInput } from "@ui-sdk/core/otp-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `OtpInput.make` returns. Parts take it, or a `OtpInput.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type OtpInputHandle = PrimitiveHandle<typeof otpInput>

const otpInputParts = createParts(otpInput, {
  root: "div",
  control: "input",
  group: "div",
  slot: "div",
  separator: "hr",
})

/**
 * A one-time code field drawn as a row of character boxes.
 *
 * `Control` is a single text input with `autocomplete="one-time-code"` that holds the whole
 * code. Each `Slot`, inside an `aria-hidden` `Group`, shows one character. `Control` submits
 * the code under `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { OtpInput } from "@adeptus/ui/otp-input"
 *
 * export const Code = Page.component({
 *   state: () => ({ code: "", otp: OtpInput.local({ id: "code", name: "code", maxLength: 6 }) }),
 * }, (_, __, ui) => {
 *   const { code, otp } = ui.state.value
 *   return otp.render({
 *     value: code,
 *     onValueChange: value => ui.state.update(s => ({ ...s, code: value })),
 *   }, () => OtpInput.Root(ui, otp, {},
 *     OtpInput.Control(ui, otp, { attrs: { "aria-label": "Verification code" } }),
 *     OtpInput.Group(ui, otp, {},
 *       ...[0, 1, 2, 3, 4, 5].map(index => OtpInput.Slot(ui, otp, { slotProps: { index } })))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const OtpInput = {
  /**
   * The `@ui-sdk/core` primitive behind the one-time code input: its slots, options and
   * behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: otpInput,
  /**
   * Creates a one-time code input that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<Parameters<typeof otpInput>[0]>) => makePrimitive(otpInput, options),
  /**
   * Creates a one-time code input owned by one `Page.component`: allocate it in the
   * component's `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<Parameters<typeof otpInput>[0]>) => localPrimitive(otpInput, options),
  ...otpInputParts,
} as const
