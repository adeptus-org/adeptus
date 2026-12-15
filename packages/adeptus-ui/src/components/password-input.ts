import { passwordInput, type PasswordInputOptions as SdkPasswordInputOptions } from "@ui-sdk/core/password-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `PasswordInput.make` returns. Parts take it, or a `PasswordInput.local` handle,
 * as their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type PasswordInputHandle = PrimitiveHandle<typeof passwordInput>

const passwordInputParts = createParts(passwordInput, {
  root: "div",
  control: "input",
  toggle: { tag: "button", defaultAttrs: { type: "button" } },
})

/**
 * A password field with a button that shows or hides the password.
 *
 * `Toggle` is a button with `aria-pressed` that controls `Control`, whose `type` switches
 * between `password` and `text`. `Control` carries the field's `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { PasswordInput } from "@adeptus/ui/password-input"
 *
 * export const Password = Page.component({
 *   state: () => ({ visible: false, password: PasswordInput.local({ id: "password" }) }),
 * }, (_, __, ui) => {
 *   const { visible, password } = ui.state.value
 *   return password.render({
 *     visible,
 *     onVisibleChange: next => ui.state.update(s => ({ ...s, visible: next })),
 *   }, () => PasswordInput.Root(ui, password, {},
 *     PasswordInput.Control(ui, password, { attrs: { "aria-label": "Password" } }),
 *     PasswordInput.Toggle(ui, password, {}, visible ? "Hide" : "Show")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const PasswordInput = {
  /**
   * The `@ui-sdk/core` primitive behind the password input: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: passwordInput,
  /**
   * Creates a password input that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<PasswordInputOptions>) => makePrimitive(passwordInput, options),
  /**
   * Creates a password input owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<PasswordInputOptions>) => localPrimitive(passwordInput, options),
  ...passwordInputParts,
} as const

/**
 * The options of the `passwordInput` primitive from `@ui-sdk/core/password-input`, which
 * `PasswordInput.make` and `PasswordInput.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type PasswordInputOptions = SdkPasswordInputOptions
